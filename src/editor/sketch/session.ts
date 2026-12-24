import { figmaFacts, prepareFigma } from '@/editor/figma/session';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import type { DesignSource } from '@/editor/interchange/model';
import { DesignReadError } from '@/editor/interchange/model';
import { readSketch } from './archive';
import { fromSketch } from './fromSketch';

/** Opens a Sketch document for the import window. */
export async function openSketch(
  bytes: Uint8Array<ArrayBuffer>,
  file: string,
): Promise<DesignSource> {
  const name = file.replace(/\.sketch$/i, '') || file;
  const figma = fromSketch(await readSketch(bytes), name);
  const { pages } = figma.manifest;
  return {
    figma,
    unseen: true,
    format: 'sketch',
    name,
    pages: pages.map(({ node, width, height }) => ({
      name: node.name,
      width,
      height,
    })),
    points: false,
    colors: ['sRGB'],
    async read() {
      // Sketch keeps a picture of one page at most.
      throw new DesignReadError('empty');
    },
    async thumbnail(index, edge, signal) {
      const facts = await figmaFacts(figma, [index]);
      const prepared = await prepareFigma(
        facts.figma!,
        new Map(
          facts.fonts.flatMap(({ family, match }) =>
            match ? [[family, match]] : [],
          ),
        ),
        {
          target: { kind: 'open' },
          name,
          locale: 'en',
          fonts: new Map(),
          links: new Map(),
          signal,
        },
      );
      try {
        const [board] = prepared.boards;
        return await exportArtboardRaster({
          artboard: board,
          locale: prepared.locale,
          format: 'png',
          pixelRatio: Math.min(2, edge / Math.max(board.width, board.height)),
          transparent: true,
        });
      } finally {
        await prepared.discard();
      }
    },
    close() {},
  };
}
