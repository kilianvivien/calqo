import { readFile, writeFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import schemas from '@sketch-hq/sketch-file-format';
import Ajv from 'ajv';
import { zipEntries } from '../src/lib/utils/unzip';
import {
  apart,
  board,
  dialog,
  openKit,
  run,
  type Any,
} from './helpers/identityKit';

/** Sketch itself is not here. Its public schema checks the file instead. */
function unpack(bytes: Uint8Array<ArrayBuffer>) {
  const files = new Map<string, Any>();
  for (const { name, method, data } of zipEntries(bytes)) {
    const raw = method === 8 ? inflateRawSync(data) : Buffer.from(data);
    files.set(name, name.endsWith('.json') ? JSON.parse(String(raw)) : raw);
  }
  return files;
}

function check(kind: string, schema: object, value: unknown) {
  const validate = new Ajv({ strict: false, unicodeRegExp: false }).compile(
    schema,
  );
  validate(value);
  expect(validate.errors ?? [], kind).toEqual([]);
}

test('carries an identity kit to Sketch and back', async ({
  page,
}, testInfo) => {
  await openKit(page);
  const before = await board(page);

  await run(page, 'file.exportEditable');
  await dialog(page).getByRole('radio', { name: 'Sketch' }).click();
  const save = dialog(page).getByRole('button', { name: 'Save file' });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const wait = page.waitForEvent('download');
  await save.click();
  const download = await wait;
  expect(download.suggestedFilename()).toBe('identity.sketch');
  const bytes = new Uint8Array(await readFile(await download.path()));

  // The file follows the public format.
  const files = unpack(bytes);
  const { default: format = schemas } = schemas as Any;
  const pages = [...files].filter(([name]) => name.startsWith('pages/'));
  expect(pages).toHaveLength(2);
  check('meta', format.meta, files.get('meta.json'));
  check('user', format.user, files.get('user.json'));
  check('document', format.document, files.get('document.json'));
  for (const [name, value] of pages) check(name, format.page, value);

  const [artboard] = pages[0][1].layers;
  const flat = (layers: Any[]): Any[] =>
    layers.flatMap((layer) => [layer, ...flat(layer.layers ?? [])]);
  const layers = flat(artboard.layers);
  const named = (name: string) => layers.find((layer) => layer.name === name);
  expect(named('Logo')).toMatchObject({ _class: 'shapeGroup', windingRule: 1 });
  expect(named('Logo').layers).toHaveLength(3);
  expect(named('Logo').style.fills[0].fillType).toBe(1);
  expect(named('Title')._class).toBe('text');
  expect(named('Body').attributedString.attributes).toHaveLength(3);
  expect(named('Cut')).toMatchObject({ hasClippingMask: true });
  expect(named('Badge').rotation).toBeCloseTo(-15);
  expect(named('Second')).toMatchObject({
    _class: 'symbolInstance',
    overrideValues: [{ value: 'Découvrir' }],
  });
  const [master] = pages[1][1].layers;
  expect(master).toMatchObject({
    _class: 'symbolMaster',
    symbolID: named('First').symbolID,
  });
  // Nothing about this computer or project leaves with the file.
  const words = [...files.values()].map((v) => JSON.stringify(v)).join('');
  expect(words).not.toContain(before.project.id);

  // And it opens again as the same design.
  await expect(dialog(page)).toHaveCount(0);
  await run(page, 'file.openDesign');
  await page.getByTestId('interchange-file').setInputFiles({
    name: 'identity.sketch',
    mimeType: '',
    buffer: Buffer.from(bytes),
  });
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  await expect(dialog(page).getByAltText('Calqo')).toBeVisible();
  // There is no picture of the original to show.
  await expect(dialog(page).getByAltText('Original')).toHaveCount(0);
  await expect(
    dialog(page).getByText(/^The file has no picture/),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('review.png') });
  await dialog(page).getByRole('button', { name: 'Open as project' }).click();
  await expect(dialog(page)).toHaveCount(0);
  const after = await board(page);
  await writeFile(testInfo.outputPath('kit.sketch'), bytes);
  for (const [name, { picture }] of Object.entries({ before, after }))
    await writeFile(
      testInfo.outputPath(`${name}.png`),
      Buffer.from(picture.split(',')[1], 'base64'),
    );
  expect(await apart(page, [before.picture, after.picture])).toBeLessThan(1);
  const back = (name: string) =>
    after.layers.find((layer: Any) => layer.name === name);
  expect(back('Logo').shape).toBe('path');
  expect(back('Logo').fill.type).toBe('linear');
  expect(Object.values(back('Title').text)).toEqual(['Été à la mer']);
  expect(
    after.layers.filter((layer: Any) => layer.layerMask?.kind === 'clip'),
  ).toHaveLength(1);
  expect(after.project.components).toHaveLength(1);
  expect(after.project.variables.colors).toMatchObject([
    { name: 'Brand', value: '#e63946' },
  ]);
  expect(back('Second').component).toBeTruthy();
});
