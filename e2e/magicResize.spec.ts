import { expect, test } from '@playwright/test';
import type { CalqoArtboard, CalqoLayer } from '../src/lib/schema';

for (const phone of [false, true]) {
  test(
    'multi-size review and one undo on ' + (phone ? 'phone' : 'desktop'),
    async ({ page }) => {
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      if (phone) {
        await page.getByRole('button', { name: 'New project' }).click();
        await page.getByRole('radio', { name: 'Blank' }).click();
      }
      await page.getByRole('button', { name: /Instagram square/i }).click();
      if (phone)
        await page
          .getByRole('button', { name: 'Workspace', exact: true })
          .click();
      else await page.getByRole('tab', { name: 'Layers' }).click();
      await page.getByText('Resize to…', { exact: true }).click();
      await page.getByRole('checkbox', { name: /Story/ }).check();
      await page.getByRole('checkbox', { name: /LinkedIn portrait/ }).check();
      await page.getByRole('spinbutton', { name: 'Width' }).fill('900');
      await page.getByRole('spinbutton', { name: 'Height' }).fill('450');
      await page.getByRole('button', { name: 'Add custom size' }).click();
      if (!phone) {
        const ai = page.getByRole('checkbox', { name: /Suggest anchors/ });
        await ai.check();
        await page.getByRole('button', { name: 'Create 3 copies' }).click();
        await expect(
          page.getByText(/Configure an AI provider or/),
        ).toBeVisible();
        await ai.uncheck();
      }
      await page.getByRole('button', { name: 'Create 3 copies' }).click();
      await expect(
        page.getByText('Review sizes', { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(async () => {
          const load = (path: string) => import('/src/' + path + '.ts');
          const { projectStore } = await load('lib/state/projectStore');
          const id = Object.keys(projectStore.getState().projects)[0];
          const boards = () => projectStore.getState().projects[id].artboards;
          const widths = boards().map((b: CalqoArtboard) => b.width);
          (await load('editor/commands/projectCommands')).undoProject(id);
          return [widths, boards().length];
        }),
      ).toEqual([[1080, 1080, 1080, 900], 1]);
    },
  );
}

test('every starter fits square → story, landscape and portrait in EN and FR', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import('/src/' + path + '.ts');
    const { safeImportProject } = await load('lib/schema/migrations');
    const { ARTBOARD_PRESETS: p } = await load('lib/schema/presets');
    const { resizeCopy } = await load('editor/resize/magicResize');
    const { flattenLayers } = await load('editor/utils/layers');
    const { loadCanvasFontFaces, collectCanvasFontFaces } = await load(
      'editor/canvas/canvasFonts',
    );
    const { measureText, measureListHeight, detectTextOverflow } = await load(
      'editor/i18n-content/translationPipeline',
    );
    const { starters } = await (await fetch('/starters/index.json')).json();
    const errors: string[] = [];
    let count = 0;
    for (const { file } of starters) {
      const parsed = safeImportProject(
        (await (await fetch('/starters/' + file)).json()).project,
      );
      if (!parsed.ok) throw Error(file);
      for (const source of parsed.project.artboards) {
        await loadCanvasFontFaces(collectCanvasFontFaces(source));
        for (const layer of flattenLayers(source.layers) as CalqoLayer[]) {
          if (layer.type !== 'text') continue;
          layer.text.en ??= Object.values(layer.text)[0] ?? '';
          layer.text.fr ??= layer.text.en + ' (édition française)';
        }
        const locales = ['en', 'fr'];
        const square = resizeCopy(source, p['ig-square'], locales);
        for (const target of [p.story, p['x-post'], p['ig-portrait']]) {
          const board = resizeCopy(square, target, locales);
          count++;
          const check = (
            layers: CalqoLayer[],
            width: number,
            height: number,
          ) => {
            for (const l of layers) {
              const key = [file, target.id, l.name].join('/');
              if (
                l.x < -0.01 ||
                l.y < -0.01 ||
                l.x + l.w > width + 0.01 ||
                l.y + l.h > height + 0.01
              )
                errors.push(key + ' bounds');
              if (l.type === 'group') check(l.children, l.w, l.h);
              for (const locale of locales) {
                // Shaped text wraps along its curve, so the plain paragraph
                // metrics do not describe it.
                if (l.type === 'text' && l.textEffects?.shape) {
                  if (detectTextOverflow(l, locale))
                    errors.push(key + ' shape ' + locale);
                } else if (l.type === 'text' && l.text[locale]?.trim()) {
                  const box = measureText(l, l.text[locale]);
                  if (!box || box.height > l.h + 0.01 || box.width > l.w + 0.01)
                    errors.push(key + ' ' + locale);
                }
                if (
                  l.type === 'list' &&
                  measureListHeight(l, locale) > l.h + 0.01
                )
                  errors.push(key + ' list');
              }
            }
          };
          check(board.layers, board.width, board.height);
        }
      }
    }
    return { count, errors };
  });
  expect(result.count).toBeGreaterThanOrEqual(126);
  expect(result.errors).toEqual([]);
});
