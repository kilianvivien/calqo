import { expect, test, type Page } from '@playwright/test';

type Kind = 'plain' | 'rich' | 'list';

async function open(page: Page, kind: Kind) {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await page.evaluate(async (kind) => {
    const load = (p: string) => import('/src/' + p + '.ts');
    const { projectStore } = await load('lib/state/projectStore');
    const { layerSchema } = await load('lib/schema/schema');
    const project = Object.values(projectStore.getState().projects)[0] as {
      id: string;
      artboards: { layers: unknown[] }[];
      activeContentLocale: string;
    };
    const locale = project.activeContentLocale;
    const words = 'one two three four five six seven eight nine ten';
    const next = structuredClone(project);
    next.artboards[0].layers = [
      layerSchema.parse({
        id: 'box',
        name: 'Box',
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        x: 200,
        y: 200,
        w: 600,
        h: 500,
        style: { fontSize: 60, letterSpacing: 2 },
        ...(kind === 'list'
          ? {
              type: 'list',
              markerGap: 20,
              marker: { kind: 'bullet' },
              items: [{ id: 'row', text: { [locale]: words } }],
            }
          : {
              type: 'text',
              text: { [locale]: words },
              ...(kind === 'rich'
                ? {
                    runs: {
                      [locale]: [{ start: 0, end: 3, color: '#ff0000' }],
                    },
                  }
                : {}),
            }),
      }),
    ];
    projectStore.getState().replaceProject(next);
  }, kind);
  await expect.poll(() => middle(page)).not.toBeNull();
  const at = (await middle(page))!;
  await page.mouse.click(at.x, at.y);
  await expect
    .poll(async () => (await handle(page, 'middle-right'))?.x ?? 0)
    .toBeGreaterThan(at.x);
}

/** A point on the first line of the text. */
async function middle(page: Page) {
  return page.evaluate(async () => {
    const { default: Konva } = await import(
      '/node_modules/.vite/deps/konva.js' as string
    );
    for (const stage of Konva.stages) {
      const node = stage.findOne('#box');
      if (!node) continue;
      const at = node.getAbsoluteTransform().point({ x: 120, y: 40 });
      const rect = stage.container().getBoundingClientRect();
      return { x: rect.x + at.x, y: rect.y + at.y };
    }
    return null;
  });
}

/** Where a handle of the selection is on screen. */
function handle(page: Page, name: string) {
  return page.evaluate(async (name) => {
    const { default: Konva } = await import(
      '/node_modules/.vite/deps/konva.js' as string
    );
    for (const stage of Konva.stages) {
      const node = stage.findOne('.' + name);
      if (!node || !stage.findOne('#box')) continue;
      const at = node.getClientRect();
      const rect = stage.container().getBoundingClientRect();
      return {
        x: rect.x + at.x + at.width / 2,
        y: rect.y + at.y + at.height / 2,
      };
    }
    return null;
  }, name);
}

/** What the canvas draws, and what the project holds. */
function read(page: Page) {
  return page.evaluate(async () => {
    const { default: Konva } = await import(
      '/node_modules/.vite/deps/konva.js' as string
    );
    const { projectStore } = await import(
      '/src/lib/state/projectStore.ts' as string
    );
    const { historyStore } = await import(
      '/src/lib/state/historyStore.ts' as string
    );
    const stage = Konva.stages.find((s: { findOne: (q: string) => unknown }) =>
      s.findOne('#box'),
    );
    const node = stage.findOne('#box');
    const project = Object.values(projectStore.getState().projects)[0] as {
      id: string;
      artboards: { layers: Record<string, never>[] }[];
    };
    const { w, h, style, markerGap } = project.artboards[0]
      .layers[0] as unknown as {
      w: number;
      h: number;
      style: { fontSize: number; letterSpacing: number };
      markerGap?: number;
    };
    return {
      drawn: { w: node.width(), scaleX: node.scaleX(), scaleY: node.scaleY() },
      saved: { w, h, ...style, markerGap },
      undo: historyStore.getState().histories[project.id]?.past.length ?? 0,
    };
  });
}

async function drag(page: Page, name: string, dx: number, dy: number) {
  const from = (await handle(page, name))!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
  // Holding still must not keep changing the box.
  await page.mouse.move(from.x + dx, from.y + dy);
  await page.mouse.move(from.x + dx, from.y + dy);
  const at = (await handle(page, name))!;
  return { from, at };
}

for (const kind of ['plain', 'rich', 'list'] as const) {
  test(`a side handle wraps ${kind} text live at its own size`, async ({
    page,
  }) => {
    await open(page, kind);
    const before = await read(page);
    const { from, at } = await drag(page, 'middle-right', -80, 0);
    const during = await read(page);
    expect(at.x - from.x).toBeCloseTo(-80, 0);
    expect(during.drawn.scaleX).toBe(1);
    expect(during.drawn.w).toBeLessThan(590);
    expect(during.saved).toEqual(before.saved);
    await page.mouse.up();
    const after = await read(page);
    expect(after.saved.w).toBeCloseTo(during.drawn.w, 1);
    expect(after.saved.h).toBeCloseTo(500, 1);
    expect(after.saved.fontSize).toBe(60);
    expect(after.undo).toBe(before.undo + 1);
  });

  test(`a corner handle scales ${kind} text with its box`, async ({ page }) => {
    await open(page, kind);
    const before = await read(page);
    await drag(page, 'bottom-right', -90, -75);
    const during = await read(page);
    expect(during.drawn.scaleX).toBeLessThan(0.95);
    expect(during.drawn.scaleX).toBeCloseTo(during.drawn.scaleY, 4);
    await page.mouse.up();
    const after = await read(page);
    const k = after.saved.w / 600;
    expect(k).toBeCloseTo(during.drawn.scaleX, 3);
    expect(after.saved.h / 500).toBeCloseTo(k, 3);
    expect(after.saved.fontSize).toBeCloseTo(60 * k, 2);
    expect(after.saved.letterSpacing).toBeCloseTo(2 * k, 2);
    if (kind === 'list') expect(after.saved.markerGap).toBeCloseTo(20 * k, 2);
    expect(after.drawn.scaleX).toBe(1);
    expect(after.undo).toBe(before.undo + 1);
  });
}
