import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.2, Phase 3 smoke: stack a headline and a call to action with auto
 * layout, bold a word from the inspector, switch to a longer French headline
 * and resize to a story. The call to action follows the copy without overlap,
 * and the emphasis survives into the SVG export.
 */

type Box = { id: string; x: number; y: number; w: number; h: number };

async function stack(page: Page, artboard = 0): Promise<{ group: Box; children: Box[] } | null> {
  return page.evaluate(async (index) => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as {
      artboards: { layers: (Box & { layout?: unknown; children?: Box[] })[] }[];
    };
    const group = project.artboards[index].layers.find((l) => l.layout);
    if (!group) return null;
    const pick = ({ id, x, y, w, h }: Box) => ({ id, x, y, w, h });
    return { group: pick(group), children: group.children!.map(pick) };
  }, artboard);
}

function expectStacked(children: Box[]) {
  for (let i = 1; i < children.length; i++)
    expect(children[i].y).toBeGreaterThanOrEqual(children[i - 1].y + children[i - 1].h);
}

test('auto layout follows a longer translation through Magic Resize', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();

  // Seed a headline and a call to action, then select both.
  await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as never as {
      id: string;
      activeContentLocale: string;
    };
    commands.addContentLocale(project.id, 'fr', { copyFrom: project.activeContentLocale });
    commands.setActiveContentLocale(project.id, 'en');
    const live = projectStore.getState().projects[project.id];
    const headline = commands.createTextLayer(live, 120, 200) as { id: string; text: Record<string, string> };
    (headline as unknown as { style: { fontWeight: number } }).style.fontWeight = 400;
    headline.text = { en: 'Big summer sale', fr: 'Les grandes soldes d’été commencent aujourd’hui' };
    commands.addLayerToActiveArtboard(project.id, headline as never);
    const cta = commands.createTextLayer(live, 120, 340) as { id: string; text: Record<string, string> };
    cta.text = { en: 'Shop now', fr: 'Acheter' };
    commands.addLayerToActiveArtboard(project.id, cta as never);
    selectionStore.getState().setSelection([headline.id, cta.id]);
  });

  await page.getByRole('button', { name: 'Add auto layout' }).click();
  const en = (await stack(page))!;
  expect(en.children).toHaveLength(2);
  expectStacked(en.children);

  // Bold a word through the inspector toolbar.
  await page.evaluate(async () => {
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as {
      artboards: { layers: { children?: { id: string }[] }[] }[];
    };
    const group = project.artboards[0].layers.find((l) => l.children)!;
    selectionStore.getState().setSelection([group.children![0].id]);
  });
  // The first locale field in the Text section is English.
  const field = page.locator('textarea').first();
  await expect(field).toHaveValue('Big summer sale');
  await field.focus();
  await field.press('ControlOrMeta+ArrowUp');
  await field.press('Home');
  for (let i = 0; i < 3; i++) await field.press('Shift+ArrowRight');
  await page.getByRole('toolbar', { name: 'Style selection' }).first().getByRole('button', { name: 'Bold' }).click();
  const runs = await page.evaluate(async () => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as {
      artboards: { layers: { children?: { runs?: unknown }[] }[] }[];
    };
    return project.artboards[0].layers.find((l) => l.children)!.children![0].runs;
  });
  expect(runs).toEqual({ en: [{ start: 0, end: 3, fontWeight: 700 }] });

  // French wraps the headline; the call to action moves down with it.
  await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const project = Object.values(projectStore.getState().projects)[0] as { id: string };
    commands.setActiveContentLocale(project.id, 'fr');
  });
  const fr = (await stack(page))!;
  expect(fr.children[0].h).toBeGreaterThan(en.children[0].h);
  expect(fr.children[1].y).toBeGreaterThan(en.children[1].y);
  expectStacked(fr.children);

  // Resize to a story: still stacked, and the SVG keeps the bold word.
  const svg = await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { exportArtboardSvg } = await import('/src/editor/export/svgExport.ts');
    const { ARTBOARD_PRESETS } = await import('/src/lib/schema/presets.ts');
    const project = Object.values(projectStore.getState().projects)[0] as {
      id: string;
      artboards: never[];
    };
    commands.magicResize(project.id, project.artboards[0], [ARTBOARD_PRESETS.story as never]);
    const live = projectStore.getState().projects[project.id];
    return (await exportArtboardSvg(live.artboards[0] as never, 'en')).svg;
  });
  const story = await stack(page, 1);
  expect(story).not.toBeNull();
  expectStacked(story!.children);
  expect(svg).toMatch(/<tspan[^>]*>Big<\/tspan>/);
});
