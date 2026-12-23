/** Kept apart from the readers, so the canvas can use it without loading them. */
export const DESIGN_ACCEPT =
  '.svg,.svgz,.pdf,.ai,.ait,image/svg+xml,application/pdf,application/illustrator';

/** Files that only the design import understands. Plain SVG drops stay
 * single-layer imports. */
export function isDesignFile(name: string, type = ''): boolean {
  return (
    /\.(pdf|ait?|svgz)$/i.test(name) ||
    /^application\/(pdf|illustrator)$/.test(type)
  );
}
