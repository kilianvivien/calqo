import { SKETCH_READY } from '@/editor/sketch/version';

/** Kept apart from the readers, so the canvas can use it without loading them. */
export const DESIGN_ACCEPT =
  '.svg,.svgz,.pdf,.ai,.ait,.psd,.psb,.zip,image/svg+xml,application/pdf,application/illustrator,image/vnd.adobe.photoshop' +
  (SKETCH_READY ? ',.sketch' : '');

/** Files that only the design import understands, or knows how to save in
 * another way. Plain SVG drops stay single-layer imports. */
export function isDesignFile(name: string, type = ''): boolean {
  return (
    /\.(pdf|ait?|svgz|ps[db]|sketch|fig|calqo-figma\.zip)$/i.test(name) ||
    /^(application\/(pdf|illustrator)|image\/vnd\.adobe\.photoshop)$/.test(type)
  );
}
