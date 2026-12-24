import { exportBudget } from './exportBudget';
import type { CalqoProject, CalqoArtboard } from '@/lib/schema';
import { carouselView } from '@/editor/carousel';
import {
  collectCanvasFontFaces,
  loadCanvasFontFaces,
} from '@/editor/canvas/canvasFonts';
import { slugifyFileName } from './calqoFile';
import { exportArtboardRaster } from './rasterExport';
import { createZip, blobToBytes, type ZipEntry } from './zip';

export async function exportPages(
  project: CalqoProject,
  targets: CalqoArtboard[],
  locales: string[],
  format: 'pdf' | 'slices',
  signal?: AbortSignal,
) {
  if (!targets.length || !locales.length) throw Error('Empty selection');
  const budget = exportBudget();
  const boards = targets.map((b) => carouselView(project, b));
  await loadCanvasFontFaces(boards.flatMap(collectCanvasFontFaces));
  const stem = slugifyFileName(project.name);
  const entries: ZipEntry[] = [];
  const dirs = new Set<string>();
  for (const locale of locales) {
    const folder = locale.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (dirs.has(folder)) throw Error('Duplicate locale');
    dirs.add(folder);
    const dir = locales.length > 1 ? folder + '/' : '';
    if (format === 'pdf') {
      const { exportPdf } = await import('./pdfExport');
      const blob = await exportPdf(boards, locale, signal);
      if (locales.length === 1) return { blob, name: stem + '.pdf' };
      budget.archive(blob.size);
      entries.push({
        name: dir + stem + '.pdf',
        data: await blobToBytes(blob),
      });
    } else {
      for (const [i, artboard] of boards.entries()) {
        signal?.throwIfAborted();
        const blob = await exportArtboardRaster({
          artboard,
          locale,
          format: 'png',
          pixelRatio: 1,
          transparent: false,
        });
        budget.archive(blob.size);
        const number = String(i + 1).padStart(
          Math.max(2, String(boards.length).length),
          '0',
        );
        entries.push({
          name: dir + number + '-' + stem + '.png',
          data: await blobToBytes(blob),
        });
      }
    }
  }
  signal?.throwIfAborted();
  return { blob: createZip(entries), name: stem + '-' + format + '.zip' };
}
