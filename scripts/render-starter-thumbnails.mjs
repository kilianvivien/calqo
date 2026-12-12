#!/usr/bin/env node
// Render the starter gallery thumbnails with the app's own canvas renderer, so
// a preview always shows what the starter opens as.
//
//   pnpm starters:thumbnails             every starter
//   pnpm starters:thumbnails book-release good-vibes
//
// Needs network access for the web fonts and an installed Chrome.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const LONG_EDGE = 480;
const root = fileURLToPath(new URL('..', import.meta.url));
const dir = `${root}public/starters/`;
const only = process.argv.slice(2);
const { starters } = JSON.parse(await readFile(`${dir}index.json`, 'utf8'));
const entries = starters.filter((s) => !only.length || only.includes(s.id));
const missing = only.filter((id) => !starters.some((s) => s.id === id));
if (missing.length) throw new Error(`Unknown starter: ${missing.join(', ')}`);

const server = await createServer({
  root,
  logLevel: 'error',
  // Writing into public/ must not reload the page mid-run.
  server: { port: 0, hmr: false, watch: null },
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  await mkdir(`${dir}thumbnails`, { recursive: true });
  for (const entry of entries) {
    const envelope = JSON.parse(await readFile(dir + entry.file, 'utf8'));
    const base64 = await page.evaluate(
      async ([project, edge]) => {
        const load = (path) => import(/* @vite-ignore */ `/src/${path}`);
        const { safeImportProject } = await load('lib/schema/index.ts');
        const { exportArtboardRaster } = await load(
          'editor/export/rasterExport.ts',
        );
        const { carouselView } = await load('editor/carousel.ts');
        const { loadCanvasFontFaces, collectCanvasFontFaces } = await load(
          'editor/canvas/canvasFonts.ts',
        );
        const result = safeImportProject(project);
        if (!result.ok) throw new Error(result.issues.join('; '));
        const board = result.project.artboards[0];
        await loadCanvasFontFaces(collectCanvasFontFaces(board));
        const blob = await exportArtboardRaster({
          artboard: carouselView(result.project, board),
          locale: result.project.activeContentLocale,
          format: 'webp',
          pixelRatio: edge / Math.max(board.width, board.height),
          transparent: false,
          quality: 0.86,
        });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
      },
      [envelope.project, LONG_EDGE],
    );
    await writeFile(
      `${dir}thumbnails/${entry.id}.webp`,
      Buffer.from(base64, 'base64'),
    );
  }
  console.log(`Rendered ${entries.length} thumbnail(s).`);
} finally {
  await browser.close();
  await server.close();
}
