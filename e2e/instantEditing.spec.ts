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

/** The 150-layer benchmark poster without photos, plus effects that paint
 * outside their layer. `blend` puts a blended layer on top. */
async function openPoster(page: Page, blend = false) {
  await page.goto('/');
  await page.evaluate(async (withBlend) => {
    const { buildFixture } = await import('/src/bench/fixtures.ts');
    const { adoptProject } = await import('/src/editor/commands/projectCommands.ts');
    const { useUiStore } = await import('/src/lib/state/uiStore.ts');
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
      (window as never as { Konva: { stages: Stage[] } }).Konva.stages.find(
        (s) => s.findOne('#shadowed') && s.container().isConnected && s.container().clientWidth > 400,
      )!;
    await adoptProject(project as never);
    useUiStore.getState().setViewport({ zoom: 0.5, pan: { x: 0, y: 0 } }, false);
  }, blend);
  await page.waitForFunction(() => window.stage?.()?.findOne('#shadowed'));
  await page.waitForTimeout(500);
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
    await page.waitForTimeout(100);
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
    await page.waitForTimeout(300);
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
    // The next autosave dies halfway: its transaction never commits.
    await db
      .transaction('rw', db.projects, async () => {
        const record = (await db.projects.get(project))!;
        await db.projects.put({ ...record, project: { broken: true } as never });
        throw new Error('crash');
      })
      .catch(() => undefined);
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
