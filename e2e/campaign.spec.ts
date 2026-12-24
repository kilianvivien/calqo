import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

async function openApp(page: Page, language = 'en') {
  await page.addInitScript((lang) => {
    localStorage.setItem('calqo-welcome-seen', '1');
    localStorage.setItem('calqo-language', lang);
  }, language);
  await page.goto('/');
  await page
    .getByRole('button', { name: /1080 x 1080/ })
    .first()
    .click();
  await expect(page.locator('canvas').first()).toBeVisible();
}

/** A headline, a price and a QR code on the first artboard. */
async function template(page: Page) {
  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { projectStore } = await load('/src/lib/state/projectStore.ts');
    const { workspaceStore } = await load('/src/lib/state/workspaceStore.ts');
    const { selectionStore } = await load('/src/lib/state/selectionStore.ts');
    const { createTextLayer, editProject } = await load(
      '/src/editor/commands/projectCommands.ts',
    );
    const { saveQr } = await load('/src/editor/commands/qrCommands.ts');
    const id = workspaceStore.getState().activeProjectId;
    const project = projectStore.getState().projects[id];
    selectionStore.getState().setActiveArtboard(project.artboards[0].id);
    const text = (name: string, y: number) => ({
      ...createTextLayer(project, 80, y),
      name,
      w: 800,
      h: 150,
      text: { en: name },
    });
    editProject(
      id,
      (draft: typeof project) => {
        draft.artboards[0].layers = [text('Product', 80), text('Price', 260)];
      },
      { undoable: true },
    );
    await saveQr(id, {
      content: { kind: 'link', url: 'example.com' },
      level: 'M',
      dark: '#000000',
      light: '#FFFFFF',
    });
  });
}

const ROWS = [
  'Product\tPrice\tLink',
  ...['Mug', 'Cup', 'Jug', 'Bowl', 'Plate'].map(
    (name, i) => `${name}\t${i + 4} €\thttps://shop.test/${name}`,
  ),
].join('\n');

async function command(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Find anything' }).fill(query);
  await page.keyboard.press('Enter');
}

test('five pasted rows become five posts that export with their own codes', async ({
  page,
}) => {
  await openApp(page);
  await template(page);
  await command(page, 'campaign');
  const dialog = page.getByRole('dialog', { name: 'Campaign' });
  await dialog.getByLabel('Paste rows from a spreadsheet').fill(ROWS);
  await expect(dialog.getByText('5 rows, 3 columns')).toBeVisible();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByText('Every row is complete.')).toBeVisible();
  await expect(dialog.getByLabel('Layer that “Price” fills')).not.toHaveValue(
    '',
  );
  await expect(dialog.getByLabel('Layer that “Link” fills')).not.toHaveValue(
    '',
  );
  await expect(dialog.getByRole('figure')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Create 5 posts' }).click();

  const sheet = page.getByRole('list', { name: 'Posts of the campaign' });
  await expect(sheet.getByRole('listitem')).toHaveCount(5);
  await page.getByRole('button', { name: 'Export…' }).click();
  await page.getByLabel('File names').fill('{product}');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export 5 files' }).click();
  const zip = readFileSync(await (await download).path());
  await expect(page.getByText('5 files saved.')).toBeVisible();
  await expect(page.getByText('Exported: 5.')).toBeVisible();

  // Read every code back from the pixels of the exported PNGs.
  await page.addScriptTag({ path: 'node_modules/jsqr/dist/jsQR.js' });
  const codes = await page.evaluate(async (base64) => {
    const { jsQR } = window as unknown as {
      jsQR: typeof import('jsqr').default;
    };
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const out: Record<string, string | undefined> = {};
    let at = 0;
    while (view.getUint32(at, true) === 0x04034b50) {
      const size = view.getUint32(at + 18, true);
      const start =
        at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(
        bytes.subarray(at + 30, at + 30 + view.getUint16(at + 26, true)),
      );
      if (name.endsWith('.png')) {
        const image = await createImageBitmap(
          new Blob([bytes.subarray(start, start + size)]),
        );
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        out[name] = jsQR(data, image.width, image.height)?.data;
      } else out[name] = undefined;
      at = start + size;
    }
    return out;
  }, zip.toString('base64'));
  expect(codes).toEqual({
    'Mug.png': 'https://shop.test/Mug',
    'Cup.png': 'https://shop.test/Cup',
    'Jug.png': 'https://shop.test/Jug',
    'Bowl.png': 'https://shop.test/Bowl',
    'Plate.png': 'https://shop.test/Plate',
    'manifest.csv': undefined,
  });

  // A changed cell is reviewed first, then only its file is out of date.
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Edit table…' }).click();
  await page.getByLabel('Mug, Price').fill('9 €');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Save and review' }).click();
  await expect(page.getByText('1 post will change.')).toBeVisible();
  await expect(page.getByText('Price: new content')).toBeVisible();
  await page.getByRole('button', { name: 'Update 1 post' }).click();
  await page.getByRole('button', { name: 'Export…' }).click();
  await expect(page.getByText('Out of date: 1.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Export 1 file' }),
  ).toBeVisible();
});

test('the palette answers in French and says why a command is unavailable', async ({
  page,
}) => {
  await openApp(page, 'fr');
  await page.keyboard.press('ControlOrMeta+k');
  const box = page.getByRole('combobox', { name: 'Tout rechercher' });
  await box.fill('dupliquer');
  const option = page.getByRole('option', { name: /Dupliquer/ }).first();
  await expect(option).toHaveAttribute('aria-disabled', 'true');
  await expect(option).toContainText('Sélectionnez');
  // The English name works too.
  await box.fill('duplicate');
  await expect(option).toBeVisible();
  await box.fill('qr');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /QR/ })).toBeVisible();
});

test('a QR code is added and edited as a layer', async ({ page }) => {
  await openApp(page);
  await command(page, 'qr code');
  const dialog = page.getByRole('dialog', { name: /QR/ });
  await dialog.getByLabel('Web address').fill('calqo.test/hello');
  await expect(dialog.getByText(/calqo\.test\/hello/)).toBeVisible();
  await dialog.getByRole('button', { name: /^Add/ }).click();
  await expect(dialog).toBeHidden();
  const edit = page.getByRole('button', { name: /Edit QR code/ });
  await expect(edit).toBeVisible();
  await edit.click();
  await expect(dialog.getByLabel('Web address')).toHaveValue(
    'calqo.test/hello',
  );
});

test('a brush is saved, tried with a mouse and with a pen, and kept', async ({
  page,
}) => {
  await openApp(page);
  await command(page, 'brushes');
  const dialog = page.getByRole('dialog', { name: 'My brushes' });
  await dialog.getByPlaceholder('Brush name').fill('Poster ink');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByText('Poster ink').first()).toBeVisible();

  // The same line, with real pressure and without.
  const box = (await dialog.getByTestId('brush-tryout').boundingBox())!;
  const draw = (pen: boolean) =>
    dialog.getByTestId('brush-tryout').evaluate(
      (element, { x, y, pen: isPen }) => {
        element.setPointerCapture = () => {};
        for (let i = 0; i <= 20; i++)
          element.dispatchEvent(
            new PointerEvent(i ? 'pointermove' : 'pointerdown', {
              bubbles: true,
              pointerId: 1,
              pointerType: isPen ? 'pen' : 'mouse',
              pressure: isPen ? i / 20 : 0.5,
              clientX: x + 20 + i * 8,
              clientY: y + 50,
            }),
          );
        element.dispatchEvent(
          new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }),
        );
      },
      { x: box.x, y: box.y, pen },
    );
  const marks = () =>
    dialog
      .getByTestId('brush-tryout')
      .locator('..')
      .locator('svg')
      .evaluateAll((all) => all.map((svg) => svg.innerHTML));
  await draw(false);
  await expect.poll(async () => (await marks())[1]).toContain('stroke-width');
  const [, mouse] = await marks();
  await draw(true);
  // Pressure changes the first line only.
  await expect.poll(async () => (await marks())[0] !== mouse).toBe(true);
  expect((await marks())[1]).toBe(mouse);

  await page.reload();
  // The command needs an open project, which takes a moment to load.
  await expect(page.locator('.konvajs-content').first()).toBeVisible();
  await command(page, 'brushes');
  await expect(dialog.getByText('Poster ink').first()).toBeVisible();
});
