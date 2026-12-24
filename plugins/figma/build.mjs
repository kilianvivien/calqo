/** Builds the Calqo plugin for Figma into `plugins/figma/dist`: one script for
 * the document and one page with everything in it for the window. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

async function bundle(entry) {
  const result = await build({
    root: here,
    configFile: false,
    logLevel: 'warn',
    resolve: { alias: { '@': resolve(root, 'src') } },
    build: {
      write: false,
      // Figma runs the document's script in an engine of its own.
      target: 'es2017',
      lib: {
        entry: resolve(here, 'src', entry),
        formats: ['iife'],
        name: 'calqo',
      },
    },
  });
  const [{ output }] = [result].flat();
  return output[0].code;
}

const [main, ui, page] = await Promise.all([
  bundle('main.ts'),
  bundle('ui.ts'),
  readFile(resolve(here, 'ui.html'), 'utf8'),
]);
const out = resolve(here, 'dist');
await mkdir(out, { recursive: true });
await writeFile(resolve(out, 'main.js'), main);
await writeFile(
  resolve(out, 'ui.html'),
  // A function, so that `$` in the script means nothing special.
  page.replace('/* script */', () => ui.replaceAll('</script', '<\\/script')),
);
console.log(`Plugin built. In Figma, import ${resolve(here, 'manifest.json')}`);
