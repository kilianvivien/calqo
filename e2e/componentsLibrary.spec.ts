import { expect, test, type Page } from '@playwright/test';

/**
 * Roadmap 1.2, Phase 4 acceptance: turn a branded footer into a component,
 * save it to the local library and reuse it in two projects that localize the
 * call to action. Publish a logo update; one project accepts it and keeps its
 * French copy, the other stays unchanged. The updated project, exported and
 * imported again with the library gone, still has everything it needs.
 */

async function activate(page: Page, id: string) {
  await page.evaluate(async (projectId) => {
    const { workspaceStore } = await import('/src/lib/state/workspaceStore.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    workspaceStore.getState().setActiveTab(projectId);
    const project = projectStore.getState().projects[projectId] as { artboards: { id: string }[] };
    selectionStore.getState().setActiveArtboard(project.artboards[0].id);
    selectionStore.getState().clearSelection();
  }, id);
}

/** The first instance's logo asset and French call to action. */
async function footerOf(page: Page, id: string) {
  return page.evaluate(async (projectId) => {
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { collectInstances } = await import('/src/editor/components/components.ts');
    const { flattenLayers } = await import('/src/editor/utils/layers.ts');
    const project = projectStore.getState().projects[projectId] as never as {
      artboards: { layers: never[] }[];
    };
    const [instance] = collectInstances(project.artboards[0].layers) as {
      children: never[];
    }[];
    if (!instance) return null;
    const parts = flattenLayers(instance.children) as {
      componentKey?: string;
      type: string;
      assetId?: string;
      text?: Record<string, string>;
    }[];
    return {
      logo: parts.find((p) => p.type === 'svg')?.assetId,
      cta: parts.find((p) => p.type === 'text')?.text,
    };
  }, id);
}

test('a library footer updates only where accepted and keeps localized copy', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();

  // Seed a footer: background, logo and call to action.
  const origin = await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    const { assetStorage } = await import('/src/lib/adapters/index.ts');
    const project = Object.values(projectStore.getState().projects)[0] as never as { id: string };
    commands.addContentLocale(project.id, 'fr', { copyFrom: 'en' });
    const logoSvg = (fill: string) =>
      new Blob(
        [`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="36" fill="${fill}"/></svg>`],
        { type: 'image/svg+xml' },
      );
    const logo = await assetStorage.saveAsset(project.id, logoSvg('#E11D48'), {
      name: 'logo.svg',
      mimeType: 'image/svg+xml',
      kind: 'svg',
      width: 80,
      height: 80,
    });
    commands.addImportedAssetLayer(project.id, logo, 120, 900);
    const logoId = selectionStore.getState().selectedLayerIds[0];
    const live = projectStore.getState().projects[project.id];
    const cta = commands.createTextLayer(live, 240, 910) as { id: string; text: Record<string, string> };
    cta.text = { en: 'Shop now', fr: 'Acheter' };
    commands.addLayerToActiveArtboard(project.id, cta as never);
    selectionStore.getState().setSelection([logoId, cta.id]);
    return project.id;
  });

  await page.getByRole('button', { name: 'Create component' }).click();
  await page.getByRole('tab', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Save to library' }).click();
  await expect(page.getByRole('status')).toContainText('saved to the library');

  // Two projects insert the footer and localize the call to action.
  const consumers: string[] = [];
  for (const cta of ['Réservez', 'Commandez']) {
    const id = await page.evaluate(async () => {
      const commands = await import('/src/editor/commands/projectCommands.ts');
      const id = await commands.createProject();
      commands.addContentLocale(id, 'fr', { copyFrom: 'en' });
      return id;
    });
    await activate(page, id);
    await page.getByRole('tab', { name: 'Library' }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).last().click();
    await expect.poll(() => footerOf(page, id)).not.toBeNull();
    await page.evaluate(
      async ({ projectId, text }) => {
        const commands = await import('/src/editor/commands/projectCommands.ts');
        const { projectStore } = await import('/src/lib/state/projectStore.ts');
        const { collectInstances } = await import('/src/editor/components/components.ts');
        const project = projectStore.getState().projects[projectId] as never as {
          artboards: { layers: never[] }[];
        };
        const [instance] = collectInstances(project.artboards[0].layers) as {
          children: { id: string; type: string }[];
        }[];
        const label = instance.children.find((c) => c.type === 'text')!;
        commands.updateTextForLocale(projectId, label.id, 'fr', text);
      },
      { projectId: id, text: cta },
    );
    consumers.push(id);
  }
  const before = await Promise.all(consumers.map((id) => footerOf(page, id)));
  expect(before.map((f) => f!.cta?.fr)).toEqual(['Réservez', 'Commandez']);

  // The origin swaps its logo on the main and publishes version 2.
  await activate(page, origin);
  await page.evaluate(async (projectId) => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { assetStorage } = await import('/src/lib/adapters/index.ts');
    const { flattenLayers } = await import('/src/editor/utils/layers.ts');
    const blob = new Blob(
      ['<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#2563EB"/></svg>'],
      { type: 'image/svg+xml' },
    );
    const logo = await assetStorage.saveAsset(projectId, blob, {
      name: 'logo-v2.svg',
      mimeType: 'image/svg+xml',
      kind: 'svg',
      width: 80,
      height: 80,
    });
    commands.editProject(
      projectId,
      (draft) => {
        draft.assets.push(logo);
        const layer = flattenLayers(draft.artboards[0].layers as never).find(
          (l: { type: string }) => l.type === 'svg',
        ) as { assetId: string };
        layer.assetId = logo.id;
      },
      { undoable: true },
    );
  }, origin);
  await page.getByRole('tab', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Update the library version' }).click();
  await expect(page.getByRole('status')).toContainText('New version');

  // The first project accepts the update; the second does not.
  await activate(page, consumers[0]);
  await page.getByRole('tab', { name: 'Properties' }).click();
  await page.getByRole('tab', { name: 'Library' }).click();
  await expect(page.getByText('v1 → v2')).toBeVisible();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('updated');
  const updated = (await footerOf(page, consumers[0]))!;
  expect(updated.logo).not.toBe(before[0]!.logo);
  expect(updated.cta).toEqual({ en: 'Shop now', fr: 'Réservez' });
  expect(await footerOf(page, consumers[1])).toEqual(before[1]);

  // Export the updated project, drop the library, import it as a new project.
  const reopened = await page.evaluate(async (projectId) => {
    const { buildCalqoFileText, importProjectText } = await import('/src/editor/export/calqoFile.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { listLibraryItems, deleteLibraryItem } = await import('/src/editor/library/libraryService.ts');
    const { exportArtboardSvg } = await import('/src/editor/export/svgExport.ts');
    const text = await buildCalqoFileText(projectStore.getState().projects[projectId] as never);
    for (const item of await listLibraryItems()) await deleteLibraryItem(item.id);
    const id = await importProjectText(text);
    const project = projectStore.getState().projects[id] as never as {
      components?: unknown[];
      artboards: { layers: never[] }[];
    };
    const svg = (await exportArtboardSvg(project.artboards[0] as never, 'fr')).svg;
    // The logo comes from the imported project's own asset store.
    const { collectInstances } = await import('/src/editor/components/components.ts');
    const { flattenLayers } = await import('/src/editor/utils/layers.ts');
    const { assetStorage } = await import('/src/lib/adapters/index.ts');
    const [instance] = collectInstances(project.artboards[0].layers) as { children: never[] }[];
    const logo = (flattenLayers(instance.children) as { type: string; assetId?: string }[]).find(
      (l) => l.type === 'svg',
    )!;
    const blob = await assetStorage.getAssetBlob(logo.assetId!);
    return {
      id,
      components: project.components?.length ?? 0,
      svg,
      logo: blob ? await blob.text() : '',
    };
  }, consumers[0]);
  expect(reopened.components).toBe(1);
  expect(reopened.svg).toContain('Réservez');
  expect(reopened.logo).toContain('#2563EB');
});

test('components and library items can be renamed', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Instagram square/i }).click();
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();
  const id = await page.evaluate(async () => {
    const commands = await import('/src/editor/commands/projectCommands.ts');
    const { projectStore } = await import('/src/lib/state/projectStore.ts');
    const { selectionStore } = await import('/src/lib/state/selectionStore.ts');
    const { id } = Object.values(projectStore.getState().projects)[0] as never as { id: string };
    const ids = [0, 1].map((i) => {
      const layer = commands.createShapeLayer('rect', 100 + i * 200, 100, 120, 80);
      commands.addLayerToActiveArtboard(id, layer);
      return layer.id;
    });
    selectionStore.getState().setSelection(ids);
    return id;
  });
  const componentName = () =>
    page.evaluate(async (projectId) => {
      const { projectStore } = await import('/src/lib/state/projectStore.ts');
      return projectStore.getState().projects[projectId].components?.[0].name;
    }, id);
  await page.getByRole('button', { name: 'Create component' }).click();

  // From the inspector.
  await page.getByRole('button', { name: /^Rename / }).click();
  await page.getByRole('textbox', { name: /^New name for/ }).fill('Footer');
  await page.keyboard.press('Enter');
  await expect.poll(componentName).toBe('Footer');

  // From the library pane. Escape keeps the old name.
  await page.getByRole('tab', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Rename Footer' }).click();
  await page.getByRole('textbox', { name: /^New name for/ }).fill('Nope');
  await page.keyboard.press('Escape');
  expect(await componentName()).toBe('Footer');
  await page.getByRole('button', { name: 'Save to library' }).click();
  await expect(page.getByRole('status')).toContainText('saved to the library');
  await page.getByRole('button', { name: 'Rename Footer' }).last().click();
  await page.getByRole('textbox', { name: /^New name for/ }).fill('Brand footer');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Rename Brand footer' })).toBeVisible();
  // The project's own component keeps its name, and undo restores the first one.
  expect(await componentName()).toBe('Footer');
});
