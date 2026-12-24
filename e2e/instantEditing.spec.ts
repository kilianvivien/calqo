import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.3, Phase 2: the canvas redraws only what changed. These checks
 * compare its shortcuts with Konva's ordinary drawing of the same scene.
 */

type Node = {
  x(): number;
  y(): number;
  id(): string;
  name(): string;
  getClientRect(): { x: number; y: number; width: number; height: number };
  getLayer(): Layer;
};
type Layer = Node & {
  on(event: string, handler: () => void): void;
  off(event: string): void;
  scaleX(): number;
  getCanvas(): { _canvas: HTMLCanvasElement };
  drawScene(): void;
  _drawChildNodes: unknown;
};
type Stage = {
  container(): HTMLElement;
  findOne(selector: string): Node;
  getIntersection(point: { x: number; y: number }): Node | null;
};
declare global {
  interface Window {
    stage(): Stage;
    renders: number;
  }
}

// A graphics chip rounds a few translucent pixels its own way. Draw without one,
// so that the limits below hold on every machine.
test.use({ launchOptions: { args: ['--disable-accelerated-2d-canvas'] } });

/** The 150-layer benchmark poster without photos, plus effects that paint
 * outside their layer. `blend` puts a blended layer on top. */
async function openPoster(page: Page, blend = false) {
  await page.goto('/');
  await page.evaluate(async (withBlend) => {
    const { buildFixture } = await import('/src/bench/fixtures.ts');
    const { adoptProject } = await import('/src/editor/commands/projectCommands.ts');
    const { project } = buildFixture('poster') as never as {
      project: { assets: unknown[]; artboards: { layers: Record<string, unknown>[] }[] };
    };
    const board = project.artboards[0];
    project.assets = [];
    board.layers = board.layers.filter((l) => l.type !== 'image' && l.type !== 'svg');
    const shape = (id: string, extra: object) => ({
      id, name: id, type: 'shape', shape: 'rect', x: 40, y: 40, w: 160, h: 90,
      rotation: 0, opacity: 0.8, visible: true, locked: false,
      fill: { type: 'solid', color: '#E11D48' }, ...extra,
    });
    board.layers.splice(3, 0, shape('under', { blendMode: 'multiply', x: 400, y: 500 }) as never);
    board.layers.push(
      shape('blurred', { x: 700, y: 200, effects: { blur: 12 } }) as never,
      shape('shadowed', {
        x: 500, y: 620, rotation: 20,
        effects: { shadow: { color: '#000', blur: 24, offsetX: 20, offsetY: 20, opacity: 0.6 } },
      }) as never,
    );
    if (withBlend) board.layers.push(shape('over', { blendMode: 'multiply', x: 420, y: 520 }) as never);
    window.stage = () =>
      (window as never as { Konva: { stages?: Stage[] } }).Konva.stages?.find(
        (s) => s.findOne('#shadowed') && s.container().isConnected && s.container().clientWidth > 400,
      ) as Stage;
    await adoptProject(project as never);
  }, blend);
  await page.waitForFunction(() => window.stage?.()?.findOne('#shadowed'));
  // A project that opens is fitted to the window. Zoom once that is done.
  await page.waitForTimeout(300);
  await page.evaluate(async () => {
    const { useUiStore } = await import('/src/lib/state/uiStore.ts');
    useUiStore.getState().setViewport({ zoom: 0.5, pan: { x: 0, y: 0 } }, false);
  });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.stage().findOne('#shadowed').getLayer().scaleX())).toBe(0.5);
}

const centre = (page: Page, id: string) =>
  page.evaluate((layerId) => {
    const rect = window.stage().findOne(`#${layerId}`).getClientRect();
    const box = window.stage().container().getBoundingClientRect();
    return { x: box.left + rect.x + rect.width / 2, y: box.top + rect.y + rect.height / 2 };
  }, id);

/** Largest channel difference between what is on screen and an ordinary draw. */
const difference = (page: Page) =>
  page.evaluate(() => {
    const layer = window.stage().findOne('#shadowed').getLayer();
    const canvas = layer.getCanvas()._canvas;
    const read = () =>
      canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const shown = read();
    const own = Object.getOwnPropertyDescriptor(layer, '_drawChildNodes')!;
    delete (layer as Partial<Layer>)._drawChildNodes;
    layer.drawScene();
    const expected = read();
    Object.defineProperty(layer, '_drawChildNodes', own);
    let max = 0;
    let painted = 0;
    let off = 0;
    for (let i = 0; i < shown.length; i++) {
      max = Math.max(max, Math.abs(shown[i] - expected[i]));
      if (expected[i]) painted++;
      if (Math.abs(shown[i] - expected[i]) > 2) off++;
    }
    return { max, painted, off: off / painted };
  });

for (const blend of [false, true])
  test(`a dragged layer looks the same as an ordinary draw${blend ? ' under a blend mode' : ''}`, async ({ page }) => {
    await openPoster(page, blend);
    const from = await centre(page, 'bench_drag');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + i * 9, from.y + i * 7);
    await page.waitForTimeout(100);
    const during = await difference(page);
    expect(during.painted).toBeGreaterThan(10_000);
    // Bitmaps round translucent edges once more than a direct draw.
    expect(during.max).toBeLessThanOrEqual(blend ? 0 : 8);
    expect(during.off).toBeLessThan(0.001);
    await page.mouse.up();
    // One exact frame follows once things settle.
    await page.waitForTimeout(600);
    expect((await difference(page)).max).toBe(0);
  });

test('only the edited layer renders again', async ({ page }) => {
  await openPoster(page);
  const count = (action: () => Promise<unknown>) =>
    (async () => {
      await page.evaluate(() => {
        window.renders = 0;
        const layer = window.stage().findOne('#shadowed').getLayer();
        layer.off('calqoContent.test');
        layer.on('calqoContent.test', () => window.renders++);
      });
      await action();
      await page.waitForTimeout(100);
      return page.evaluate(() => window.renders);
    })();
  const from = await centre(page, 'bench_drag');
  await page.mouse.click(from.x, from.y);
  // A layer reports its commit and its refreshed effects.
  expect(await count(() => page.keyboard.press('ArrowRight'))).toBeLessThanOrEqual(3);
  expect(await count(() => page.keyboard.press('Control+z'))).toBeLessThanOrEqual(3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y);
  expect(
    await count(async () => {
      for (let i = 0; i < 10; i++) await page.mouse.move(from.x + 10 + i * 4, from.y + i);
    }),
  ).toBe(0);
  await page.mouse.up();
  // A slider-style change to one layer, then typing in one.
  const edit = (id: string, patch: object) =>
    page.evaluate(
      async ([layerId, change]) => {
        const { updateLayerInActiveArtboard } = await import('/src/editor/commands/projectCommands.ts');
        const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
        updateLayerInActiveArtboard(
          workspaceStore.getState().activeProjectId!, layerId as string, change as never,
        );
      },
      [id, patch] as const,
    );
  expect(await count(() => edit('bench_drag', { opacity: 0.4 }))).toBeLessThanOrEqual(3);
  expect(await count(() => edit('bench_text', { text: { en: 'Typing' } }))).toBeLessThanOrEqual(3);
});

test('culling keeps the picture and hit targets at every zoom', async ({ page }) => {
  await openPoster(page);
  for (const zoom of [0.25, 1, 4]) {
    await page.evaluate(async (value) => {
      const { useUiStore } = await import('/src/lib/state/uiStore.ts');
      useUiStore.getState().setViewport({ zoom: value, pan: { x: -60 * value, y: 90 * value } }, false);
    }, zoom);
    await page.waitForTimeout(600);
    expect((await difference(page)).max).toBe(0);
    const wrong = await page.evaluate(() => {
      const layer = window.stage().findOne('#shadowed').getLayer() as Layer & {
        draw(): void;
      };
      const box = window.stage().container();
      const probe = () => {
        const hits: string[] = [];
        for (let x = 10; x < box.clientWidth; x += 24)
          for (let y = 10; y < box.clientHeight; y += 24)
            hits.push(window.stage().getIntersection({ x, y })?.id() ?? '');
        return hits;
      };
      layer.draw();
      const actual = probe();
      const own = Object.getOwnPropertyDescriptor(layer, '_drawChildNodes')!;
      delete (layer as Partial<Layer>)._drawChildNodes;
      layer.draw();
      const expected = probe();
      Object.defineProperty(layer, '_drawChildNodes', own);
      layer.draw();
      return {
        wrong: actual.filter((id, i) => id !== expected[i]).length,
        found: expected.filter(Boolean).length,
      };
    });
    expect(wrong.found).toBeGreaterThan(20);
    expect(wrong.wrong).toBe(0);
  }
});

test('an edit survives a reload before autosave finishes the next one', async ({ page }) => {
  await openPoster(page);
  const id = await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
    const { db } = await import('/src/lib/db/dexie.ts');
    const project = workspaceStore.getState().activeProjectId!;
    commands.updateLayerInActiveArtboard(project, 'bench_drag', { x: 111 });
    await commands.saveProject(project);
    // The next autosave dies after writing the artboard, before the project.
    const crash = () => {
      throw new Error('crash');
    };
    db.projects.hook('updating', crash);
    commands.updateLayerInActiveArtboard(project, 'bench_drag', { x: 222 });
    if (await commands.saveProject(project)) throw new Error('The save should fail');
    return project;
  });
  await page.reload();
  const x = await page.evaluate(async (projectId) => {
    const { storage } = await import('/src/lib/adapters/index.ts');
    const project = await storage.getProject(projectId);
    return project!.artboards[0].layers.find((l: { id: string }) => l.id === 'bench_drag')!.x;
  }, id);
  expect(x).toBe(111);
});

test('unchanged layers stay in a bitmap while panning, sliding and brushing', async ({ page }) => {
  await openPoster(page);
  /** Draw calls made for artwork layers while `action` runs. */
  const drawn = (action: () => Promise<unknown>) =>
    (async () => {
      await page.evaluate(() => {
        const layer = window.stage().findOne('#shadowed').getLayer() as never as {
          getChildren(): { name(): string; drawScene: (...args: unknown[]) => unknown }[];
        };
        window.renders = 0;
        for (const child of layer.getChildren()) {
          if (child.name() !== 'calqo-layer') continue;
          delete (child as { drawScene?: unknown }).drawScene;
          const draw = child.drawScene;
          child.drawScene = function (...args) {
            window.renders++;
            return draw.apply(this, args);
          };
        }
      });
      await action();
      return page.evaluate(() => window.renders);
    })();
  const frames = (kind: 'pan' | 'slider' | 'overlay') =>
    page.evaluate(async (what) => {
      const { useUiStore } = await import('/src/lib/state/uiStore.ts');
      const commands = await import('/src/editor/commands/projectCommands.ts');
      const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
      const id = workspaceStore.getState().activeProjectId!;
      // Hold the pointer, as a person would. Otherwise a slow machine takes the
      // time between two frames for a pause, and draws everything exactly.
      window.dispatchEvent(new PointerEvent('pointerdown'));
      for (let i = 1; i <= 20; i++) {
        if (what === 'pan')
          useUiStore.getState().setViewport({ zoom: 0.5, pan: { x: i * 2.3, y: i * 1.7 } }, false);
        else if (what === 'slider')
          commands.updateLayerInActiveArtboard(id, 'bench_drag', { opacity: 1 - i / 40 });
        else useUiStore.getState().setGuides([{ axis: 'x', position: i }]);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
      window.dispatchEvent(new PointerEvent('pointerup'));
      useUiStore.getState().setGuides([]);
    }, kind);
  const total = await page.evaluate(
    () =>
      (window.stage().findOne('#shadowed').getLayer() as never as { find(s: string): unknown[] })
        .find('.calqo-layer').length,
  );
  expect(total).toBeGreaterThan(100);
  // Twenty ordinary frames would draw every layer twenty times.
  for (const kind of ['pan', 'slider', 'overlay'] as const) {
    expect(await drawn(() => frames(kind)), kind).toBeLessThan(total * 6);
    await page.waitForTimeout(600);
    expect((await difference(page)).max, kind).toBe(0);
  }
  // The brush: only the stroke is drawn, and the finished stroke lands.
  await page.evaluate(async () => {
    const { useUiStore } = await import('/src/lib/state/uiStore.ts');
    useUiStore.getState().setActiveTool('brush');
  });
  const from = await centre(page, 'bench_drag');
  await page.waitForTimeout(300);
  const strokes = await drawn(async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 25; i++) await page.mouse.move(from.x + i * 4, from.y + i * 2);
  });
  expect(strokes).toBeLessThan(total * 6);
  await page.mouse.up();
  await page.waitForTimeout(600);
  expect((await difference(page)).max).toBe(0);
});

test('text on the canvas is spaced as it is in exports', async ({ page }) => {
  await openPoster(page);
  const [shown, exported] = await page.evaluate(() => {
    const measure = (canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d')!;
      context.save();
      context.font = '100px Arial';
      const { width } = context.measureText('Letter spacing');
      context.restore();
      return width;
    };
    return [
      measure(window.stage().findOne('#shadowed').getLayer().getCanvas()._canvas),
      measure(document.createElement('canvas')),
    ];
  });
  expect(shown).toBe(exported);
});

test('reopening shows a picture of the project before it has loaded', async ({ page }) => {
  await openPoster(page);
  await page.evaluate(async () => {
    const { saveProject } = await import('/src/editor/commands/projectCommands.ts');
    const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
    await saveProject(workspaceStore.getState().activeProjectId!);
  });
  await page.waitForFunction(() => localStorage.getItem('calqo-launch-preview'), null, {
    timeout: 20_000,
  });
  // Hold the app back, as a slow start would.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/src/startApp.tsx*', async (route) => {
    await held;
    await route.continue();
  });
  await page.reload({ waitUntil: 'commit' });
  const picture = page.locator('#boot-preview');
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(100);
  release();
  await page.waitForFunction(() =>
    (window as never as { Konva?: { stages: Stage[] } }).Konva?.stages.some((s) => s.findOne('#shadowed')),
  );
  await expect(picture).toHaveCount(0);
});

test('a busy poster stays usable with a thumbnail and a review running', async ({ page }) => {
  test.slow();
  await openPoster(page);
  await page.evaluate(async () => {
    const { useUiStore } = await import('/src/lib/state/uiStore.ts');
    useUiStore.getState().setReviewOpen(true);
    // The project manager keeps a live thumbnail elsewhere; mount one here.
    const [{ createRoot }, react, { ArtboardThumbnail }, { useActiveProject }] = await Promise.all([
      import('/node_modules/.vite/deps/react-dom_client.js' as string),
      import('/node_modules/.vite/deps/react.js' as string),
      import('/src/editor/canvas/ArtboardThumbnail.tsx'),
      import('/src/lib/state/selectors.ts'),
    ]);
    const React = react.default ?? react;
    const Live = () => {
      const project = useActiveProject()!;
      return React.createElement(ArtboardThumbnail, {
        project, artboard: project.artboards[0], maxWidth: 90, maxHeight: 90,
      });
    };
    const host = document.createElement('div');
    host.id = 'live-thumbnail';
    host.style.cssText = 'position:fixed;left:0;bottom:0;pointer-events:none';
    document.body.append(host);
    (createRoot ?? (await import('/node_modules/.vite/deps/react-dom_client.js' as string)).default.createRoot)(host).render(React.createElement(Live));
  });
  await expect(page.getByTestId('review-panel')).toBeVisible();
  await expect(page.locator('#live-thumbnail canvas')).toHaveCount(1);
  const original = await page.evaluate(async () => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
    return JSON.stringify(
      projectStore.getState().projects[workspaceStore.getState().activeProjectId!].artboards,
    );
  });
  const from = await centre(page, 'bench_drag');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + i * 6, from.y + i * 4);
  await page.mouse.up();
  // 79 more steps: typing and slider changes.
  await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
    const id = workspaceStore.getState().activeProjectId!;
    for (let i = 0; i < 79; i++) {
      commands.updateLayerInActiveArtboard(
        id,
        i % 2 ? 'bench_text' : 'bench_drag',
        (i % 2 ? { text: { en: `Typing ${i}` } } : { opacity: 0.3 + i / 200 }) as never,
      );
      if (i % 8 === 0) await new Promise(requestAnimationFrame);
    }
  });
  for (let i = 0; i < 80; i++) await page.keyboard.press('Control+z');
  const restored = await page.evaluate(async () => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
    return JSON.stringify(
      projectStore.getState().projects[workspaceStore.getState().activeProjectId!].artboards,
    );
  });
  expect(restored).toBe(original);
  await page.waitForTimeout(800);
  expect((await difference(page)).max).toBe(0);
});

test('opening a slow file shows progress and can be cancelled', async ({ page }) => {
  await openPoster(page);
  await page.evaluate(async () => {
    const { assetStorage } = await import('/src/lib/adapters/index.ts');
    const restore = assetStorage.restoreAsset.bind(assetStorage);
    assetStorage.restoreAsset = async (...args: Parameters<typeof restore>) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return restore(...args);
    };
  });
  const openTabs = () =>
    page.evaluate(async () => {
      const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
      return workspaceStore.getState().openTabIds.length;
    });
  const before = await openTabs();
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const text = await page.evaluate(async (dataUrl) => {
    const { createDefaultProject } = await import('/src/lib/schema/defaults.ts');
    const project = createDefaultProject();
    project.assets.push({
      id: 'photo', storageKey: 'photo', name: 'photo.png', kind: 'raster',
      mimeType: 'image/png', createdAt: project.createdAt,
    } as never);
    return JSON.stringify({
      kind: 'calqo.project', formatVersion: 1, project,
      assets: [{ id: 'photo', name: 'photo.png', mimeType: 'image/png', dataUrl }],
    });
  }, png);
  const file = { name: 'slow.calqo', mimeType: 'application/json', buffer: Buffer.from(text) };
  const input = page.locator('input[type="file"][accept*=".calqo"]').first();
  await input.setInputFiles(file);
  const notice = page.getByRole('status').filter({ hasText: 'Opening the project' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Cancel' }).click();
  await expect(notice).toHaveCount(0);
  expect(await openTabs()).toBe(before);
  // The same file opens when it is left alone.
  await input.setInputFiles(file);
  await expect.poll(openTabs).toBe(before + 1);
});
