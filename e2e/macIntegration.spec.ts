import { expect, test, type Page } from '@playwright/test';

async function open(page: Page) {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Instagram square/i })
    .first()
    .click();
  await expect(page.locator('canvas').first()).toBeVisible();
}

const layers = (page: Page) =>
  page.evaluate(async () => {
    const { projectStore } = await import(
      /* @vite-ignore */ '/src/lib/state/projectStore.ts' as string
    );
    const { workspaceStore } = await import(
      /* @vite-ignore */ '/src/lib/state/workspaceStore.ts' as string
    );
    return projectStore.getState().projects[
      workspaceStore.getState().activeProjectId
    ].artboards[0].layers;
  });

test('pastes styled text, SVG and an image from other apps', async ({ page }) => {
  await open(page);
  const paste = (data: Record<string, string>, png = false) =>
    page.evaluate(
      async ({ data, png }) => {
        const transfer = new DataTransfer();
        for (const [type, value] of Object.entries(data))
          transfer.setData(type, value);
        if (png) {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 40;
          const blob = await new Promise<Blob | null>((done) =>
            canvas.toBlob(done),
          );
          transfer.items.add(new File([blob!], 'a.png', { type: 'image/png' }));
        }
        document.body.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true }),
        );
      },
      { data, png },
    );
  await paste({
    'text/html': '<p>Été <b>gras</b></p>',
    'text/plain': 'Été gras',
  });
  await expect.poll(async () => (await layers(page)).length).toBe(1);
  await paste({
    'text/plain':
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>',
  });
  await expect.poll(async () => (await layers(page)).length).toBe(2);
  await paste({}, true);
  await expect.poll(async () => (await layers(page)).length).toBe(3);
  const [text, svg, image] = await layers(page);
  expect(text.type).toBe('text');
  expect(Object.values(text.runs)[0]).toEqual([
    { start: 4, end: 8, fontWeight: 700 },
  ]);
  expect(svg.type).not.toBe('image');
  expect(image.type).toBe('image');
});

test('drops a file where the pointer is', async ({ page }) => {
  await open(page);
  const stage = page.locator('.konvajs-content').first();
  const box = (await stage.boundingBox())!;
  await stage.evaluate(
    async (element, at) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 40;
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([blob!], 'a.png', { type: 'image/png' }));
      element.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer,
          bubbles: true,
          cancelable: true,
          clientX: at.x,
          clientY: at.y,
        }),
      );
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect.poll(async () => (await layers(page)).length).toBe(1);
  const [image] = await layers(page);
  // The middle of the canvas is close to the middle of the 1080 px board.
  expect(Math.abs(image.x - 540)).toBeLessThan(60);
  expect(Math.abs(image.y - 540)).toBeLessThan(120);
});

test('follows the system appearance while open', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
});

test('prepares the board as a PNG file to drag', async ({ page }) => {
  await open(page);
  const grip = page.getByRole('button', { name: 'Drag the artboard as a PNG' });
  await grip.hover();
  await expect(grip.locator('..')).toHaveAttribute('draggable', 'true');
  const types = await grip.locator('..').evaluate((element) => {
    const dataTransfer = new DataTransfer();
    element.dispatchEvent(
      new DragEvent('dragstart', { dataTransfer, bubbles: true }),
    );
    return { files: dataTransfer.files.length, url: dataTransfer.getData('DownloadURL') };
  });
  expect(types.files).toBe(1);
  expect(types.url).toMatch(/^image\/png:.+\.png:blob:/);
});
