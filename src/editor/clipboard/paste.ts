import { clipboard, type RichClipboard } from '@/lib/adapters';
import { artboardPointAtPointer } from '@/editor/canvas/stagePoint';
import {
  addImportedAssetLayer,
  addPastedText,
  copySelectedLayers,
  hasClipboardLayers,
  importSvgFile,
  pasteLayers,
} from '@/editor/commands/projectCommands';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { pastedRange } from '@/editor/charts/chartData';
import { addChart, kindForTable } from '@/editor/commands/chartCommands';
import { saveImageBlobAsset } from '@/lib/utils/imageAsset';
import { collectLayerText } from './layerText';
import { parseStyledText } from './styledText';

/** Text placed on the system clipboard with the last layer copy. While it is
 * still there, Paste means those layers; anything else came from another app. */
let ownText: string | null = null;

const SVG_TEXT = /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i;

/** Copy the selected layers, and their text for use in other apps. */
export async function copyLayers(projectId: string): Promise<void> {
  const project = projectStore.getState().projects[projectId];
  const { selectedLayerIds, activeArtboardId } = selectionStore.getState();
  if (!project || !selectedLayerIds.length) return;
  copySelectedLayers(projectId);
  const board =
    project.artboards.find((b) => b.id === activeArtboardId) ??
    project.artboards[0];
  const text = collectLayerText(
    board.layers,
    selectedLayerIds,
    project.activeContentLocale,
  );
  ownText = (await clipboard.writeText(text)) ? text : null;
}

function target(projectId: string) {
  const project = projectStore.getState().projects[projectId];
  if (!project) return null;
  const { activeArtboardId } = selectionStore.getState();
  const board =
    project.artboards.find((b) => b.id === activeArtboardId) ??
    project.artboards[0];
  return {
    board,
    locale: project.activeContentLocale,
    point: artboardPointAtPointer() ?? {
      x: Math.round(board.width * 0.15),
      y: Math.round(board.height * 0.15),
    },
  };
}

/** Paste by a fixed order, so the same clipboard always gives the same result:
 * layers copied in Calqo, then SVG, spreadsheet cells, an image, styled text and plain text. */
export async function pasteContent(
  projectId: string,
  content: RichClipboard,
): Promise<boolean> {
  const { image, svg, html, text } = content;
  const own = hasClipboardLayers() && ownText !== null && text === ownText;
  const empty = !image && !svg && !html && !text?.trim();
  if (own || empty) {
    if (!hasClipboardLayers()) return false;
    pasteLayers(projectId);
    return true;
  }
  const place = target(projectId);
  if (!place) return false;
  const { board, point, locale } = place;
  const markup = svg ?? (text && SVG_TEXT.test(text) ? text : null);
  if (markup) {
    const file = new File([markup], 'Pasted.svg', { type: 'image/svg+xml' });
    await importSvgFile(projectId, board.id, file, { point });
    return true;
  }
  // Spreadsheets add a picture of the cells as well. The cells make a chart.
  const range = text && pastedRange(text, locale);
  if (range) {
    addChart(projectId, kindForTable(range), { read: range });
    return true;
  }
  // Word processors add a picture of the copied text. The text is what counts.
  const styled = html ? parseStyledText(html) : null;
  if (image && !(styled && text?.trim())) {
    const asset = await saveImageBlobAsset(projectId, image, {
      name: image instanceof File && image.name ? image.name : 'Pasted image.png',
      mimeType: image.type || 'image/png',
    });
    addImportedAssetLayer(projectId, asset, point.x, point.y);
    return true;
  }
  const value = styled ?? (text?.trim() ? { text: text.trimEnd(), runs: [], base: {} } : null);
  if (!value) return false;
  addPastedText(projectId, board.id, value, point);
  return true;
}

/** Everything a browser paste event carries. */
export function readPasteEvent(data: DataTransfer): RichClipboard {
  const image = [...data.files].find((file) =>
    /^image\/(png|jpeg|webp)$/.test(file.type),
  );
  const svg = [...data.files].find((file) => file.type === 'image/svg+xml');
  return {
    image: image ?? svg ?? null,
    svg: data.getData('image/svg+xml') || null,
    html: data.getData('text/html') || null,
    text: data.getData('text/plain') || null,
  };
}
