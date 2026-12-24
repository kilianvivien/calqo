import type { CalqoProject, CalqoArtboard, CalqoLayer } from '@/lib/schema';

export function carouselPages(project: CalqoProject, board: CalqoArtboard) {
  return board.carousel
    ? project.artboards.filter((b) => b.carousel?.id === board.carousel?.id)
    : [];
}

export function carouselBackground(
  project: CalqoProject,
  board: CalqoArtboard,
) {
  if (!board.carousel?.continuous) return board.background;
  const pages = carouselPages(project, board);
  return (
    pages.find((p) => p.id === board.carousel?.backgroundId) ??
    pages[0] ??
    board
  ).background;
}

const hasNumbers = (layer: CalqoLayer): boolean =>
  layer.type === 'group'
    ? layer.children.some(hasNumbers)
    : layer.type === 'text' &&
      Object.values(layer.text).some((text) => text.includes('{{page'));

function resolveNumbers(
  layers: CalqoLayer[],
  index: number,
  count: number,
): CalqoLayer[] {
  return layers.map((layer) => {
    // Keep the identity of other layers, so the canvas can skip them.
    if (!hasNumbers(layer)) return layer;
    if (layer.type === 'group')
      return {
        ...layer,
        children: resolveNumbers(layer.children, index, count),
      };
    if (layer.type !== 'text') return layer;
    return {
      ...layer,
      text: Object.fromEntries(
        Object.entries(layer.text).map(([locale, text]) => [
          locale,
          text
            .replaceAll('{{page}}', String(index + 1))
            .replaceAll('{{pages}}', String(count)),
        ]),
      ),
    };
  });
}

// Resolve only at render time. Reordering artboards renumbers the pages and
// moves their background windows without rewriting any authored content.
export function carouselView(
  project: CalqoProject,
  board: CalqoArtboard,
): CalqoArtboard {
  if (!board.carousel) return board;
  const pages = carouselPages(project, board);
  const index = pages.findIndex((p) => p.id === board.id);
  if (index < 0) return board;
  const layers = resolveNumbers(board.layers, index, pages.length);
  let background = board.background;
  if (board.carousel.continuous) {
    const fill = carouselBackground(project, board);
    if (fill.type === 'solid') background = fill;
    else {
      const base = {
        id: 'carousel-bg-' + board.id,
        name: '',
        x: pages.slice(0, index).reduce((offset, p) => offset - p.width, 0),
        y: 0,
        w: pages.reduce((sum, p) => sum + p.width, 0),
        h: board.height,
        visible: true,
        locked: true,
        opacity: 1,
        rotation: 0,
      };
      layers.unshift(
        fill.type === 'image'
          ? { ...base, ...fill }
          : { ...base, type: 'shape', shape: 'rect', fill },
      );
      background = { type: 'solid', color: '#ffffff' };
    }
  }
  return { ...board, background, layers };
}
