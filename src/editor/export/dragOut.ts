import { desktop } from '@/lib/adapters';
import { carouselView } from '@/editor/carousel';
import { findLayer } from '@/editor/utils/layers';
import type { CalqoArtboard, CalqoLayer, CalqoProject } from '@/lib/schema';
import { rasterBudgetError } from '@/lib/schema/budgets';
import { exportArtboardRaster, rasterFilename } from './rasterExport';

/** Bounds of rotated layers, in artboard coordinates. */
function rotatedBounds(layers: CalqoLayer[]) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y, w, h, rotation } of layers) {
    const angle = (rotation * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const [px, py] of [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ]) {
      const cx = x + px * cos - py * sin;
      const cy = y + px * sin + py * cos;
      left = Math.min(left, cx);
      top = Math.min(top, cy);
      right = Math.max(right, cx);
      bottom = Math.max(bottom, cy);
    }
  }
  return { left, top, right, bottom };
}

/** A transparent board holding only the selected top-level layers. Nested
 * layers belong to their group, so a selection inside one exports the board. */
export function selectionBoard(
  board: CalqoArtboard,
  ids: string[],
): CalqoArtboard | null {
  const layers = board.layers.filter((l) => ids.includes(l.id) && l.visible);
  if (!layers.length || ids.some((id) => !board.layers.some((l) => l.id === id)))
    return null;
  const { left, top, right, bottom } = rotatedBounds(layers);
  // Room for strokes, shadows and glows drawn outside the layer's box.
  const pad = layers.some(
    (l) =>
      l.effects ||
      l.sticker ||
      (l.type === 'shape' && l.stroke) ||
      (l.type === 'text' && (l.textEffects || l.style.shadow || l.style.stroke)),
  )
    ? 48
    : 0;
  const x = Math.floor(left - pad);
  const y = Math.floor(top - pad);
  const width = Math.max(1, Math.ceil(right + pad) - x);
  const height = Math.max(1, Math.ceil(bottom + pad) - y);
  if (rasterBudgetError(width, height, 1)) return null;
  // Clip masks refer to a sibling that may not be selected; keep it hidden.
  const sources = layers.flatMap((l) =>
    l.layerMask?.kind === 'clip' && !ids.includes(l.layerMask.sourceId)
      ? [findLayer(board.layers, l.layerMask.sourceId)]
      : [],
  );
  return {
    ...board,
    width,
    height,
    layers: [
      ...sources.filter((l) => l !== null && l !== undefined).map((l) => ({ ...l, visible: false })),
      ...layers,
    ].map((l) => ({ ...l, x: l.x - x, y: l.y - y })),
  };
}

export async function renderDragPng(
  project: CalqoProject,
  board: CalqoArtboard,
  selectedIds: string[],
): Promise<File> {
  const selection = selectedIds.length ? selectionBoard(board, selectedIds) : null;
  const artboard = selection ?? carouselView(project, board);
  const pixelRatio = rasterBudgetError(artboard.width, artboard.height, 2)
    ? 1
    : 2;
  const blob = await exportArtboardRaster({
    artboard,
    locale: project.activeContentLocale,
    format: 'png',
    pixelRatio,
    transparent: selection !== null,
  });
  const name =
    selection && selectedIds.length === 1
      ? (findLayer(board.layers, selectedIds[0])?.name ?? board.name)
      : board.name;
  return new File([blob], rasterFilename(project.name, name, 'png', pixelRatio), {
    type: 'image/png',
  });
}

/** Attach a finished PNG to a browser drag: a file for the desktop (Chromium)
 * and for other pages. */
export function fillDragData(data: DataTransfer, file: File, url: string): void {
  data.effectAllowed = 'copy';
  data.setData('DownloadURL', `image/png:${file.name}:${url}`);
  data.items?.add(file);
}

export const stageNativeDrag = (file: File) => desktop.stageFile(file, file.name);
