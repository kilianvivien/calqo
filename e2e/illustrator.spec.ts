import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import {
  fakeIllustrator,
  fromBinary,
  toBinary,
} from '../src/tests/fixtures/fakeIllustrator';
import {
  apart,
  board,
  dialog,
  openKit,
  run,
  type Any,
} from './helpers/identityKit';

/** Illustrator is a stand-in here, but the companion's own script builds the
 * design in it and saves it again. */
test('carries an identity kit to Illustrator and back', async ({
  page,
}, testInfo) => {
  await openKit(page);
  const before = await board(page);
  await run(page, 'file.exportEditable');
  await dialog(page).getByRole('radio', { name: 'Figma' }).click();
  const save = dialog(page).getByRole('button', { name: 'Save file' });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const wait = page.waitForEvent('download');
  await save.click();
  const sent = await readFile(await (await wait).path());
  await expect(dialog(page)).toHaveCount(0);

  const fake = fakeIllustrator({
    picture: toBinary(
      Buffer.from(before.picture.split(',')[1], 'base64') as Uint8Array,
    ),
    fonts: [
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
      { family: 'Lora', style: 'Bold' },
    ],
  });
  const script = fake.load(
    await readFile('plugins/illustrator/Calqo.jsx', 'utf8'),
  );
  const report = script.open(toBinary(sent), () => true);
  // Illustrator does not let a script add a shadow.
  expect(report.notes).toEqual(['Shade: shadow or blur was left out']);
  const doc = fake.app.activeDocument;
  const back = fromBinary(script.save(doc, [0]));

  await run(page, 'file.openDesign');
  await page.getByTestId('interchange-file').setInputFiles({
    name: 'Kit.calqo-figma.zip',
    mimeType: '',
    buffer: Buffer.from(back),
  });
  await expect(
    dialog(page)
      .getByText(/Illustrator/)
      .first(),
  ).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('review.png') });
  await dialog(page).getByRole('button', { name: 'Open as project' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const after = await board(page);
  for (const [name, { picture }] of Object.entries({ before, after }))
    await writeFile(
      testInfo.outputPath(`${name}.png`),
      Buffer.from(picture.split(',')[1], 'base64'),
    );
  // The shadow is all that is gone.
  expect(await apart(page, [before.picture, after.picture])).toBeLessThan(1.5);
  const named = (name: string) =>
    after.layers.find((layer: Any) => layer.name === name);
  expect(named('Logo').shape).toBe('path');
  expect(named('Logo').fill.type).toBe('linear');
  expect(named('Sun').fill.type).toBe('radial');
  expect(Object.values(named('Title').text)).toEqual(['Été à la mer']);
  expect(
    after.layers.filter((layer: Any) => layer.layerMask?.kind === 'clip'),
  ).not.toHaveLength(0);
});

/** What Illustrator writes with and without "Create PDF Compatible File". */
async function file(...lines: string[]) {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([500, 300]);
  lines.forEach((line, i) => sheet.drawText(line, { x: 40, y: 240 - 40 * i }));
  return Buffer.from(await pdf.save());
}

test('opens both kinds of Illustrator files or says what to do', async ({
  page,
}) => {
  await openKit(page);
  await run(page, 'file.openDesign');
  const input = page.getByTestId('interchange-file');
  const mimeType = 'application/postscript';
  await input.setInputFiles({
    name: 'plain.ai',
    mimeType,
    buffer: await file(
      'This is an Adobe Illustrator File that was',
      'saved without PDF Content.',
    ),
  });
  await expect(
    dialog(page).getByText(/turn on Create PDF Compatible File/),
  ).toBeVisible();
  // The same window takes the file that was saved again.
  await input.setInputFiles({
    name: 'logo.ai',
    mimeType,
    buffer: await file('Brand'),
  });
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await dialog(page).getByRole('button', { name: 'Open as project' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const { layers } = await board(page);
  expect(layers).toMatchObject([{ type: 'text' }]);
  expect(Object.values(layers[0].text)).toEqual(['Brand']);
});
