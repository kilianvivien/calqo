import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  TextLayer,
} from '@/lib/schema';
import { boardWithoutCharts } from '@/editor/charts/chartLayers';
import { artboardForLocale } from '@/editor/layout/autoLayout';
import {
  collectCanvasFontFaces,
  loadCanvasFontFaces,
} from '@/editor/canvas/canvasFonts';
import { exportArtboardSvg } from '@/editor/export/svgExport';
import { escapeMarkup, round } from '@/editor/export/styleConversions';
import { slugifyFileName } from '@/editor/export/calqoFile';
import { resolveLocaleValue } from '@/editor/i18n-content/translationPipeline';
import { operate } from '@/editor/paths/operations';
import { pathBox } from '@/editor/paths/geometry';
import { isRichText } from '@/editor/typography/richText';
import { assetStorage } from '@/lib/adapters';
import {
  parseSvgRoot,
  readSvgViewport,
  sanitizeSvg,
  svgLength,
} from '@/lib/utils/svg';
import type { DesignNode, DesignNote } from './model';
import { openSvg } from './svgRead';
import { SKETCH_READY } from '@/editor/sketch/version';
import { middleShift } from './textMetrics';
import type { ReportEntry } from './toLayers';

export interface EditableOptions {
  format: 'svg' | 'pdf' | 'psd' | 'figma' | 'sketch';
  /** Keep text editable where the format and font allow, or draw outlines, or
   * pixels in a Photoshop file. */
  text: 'live' | 'paths';
  /** More than one writes a folder for each. */
  locales: string[];
  signal: AbortSignal;
}
export interface EditableExport {
  files: { name: string; blob: Blob }[];
  entries: ReportEntry[];
}

type BoardOptions = Omit<EditableOptions, 'locales'> & { locale: string };

/** Whether Photoshop files may carry text to type in. Photoshop lays it out
 * again, so this stays off until a person has compared the two there. */
export const PSD_TEXT_CHECKED = false;

const INKSCAPE = 'http://www.inkscape.org/namespaces/inkscape';

/** Text without styling that a single outline cannot carry. */
const isPlainText = (layer: TextLayer) =>
  !layer.textEffects &&
  !layer.sticker &&
  !layer.style.shadow &&
  !isRichText(layer);

/** One board as an SVG that other editors can take apart. */
async function boardSvg(
  source: CalqoArtboard,
  index: number,
  { format, text, locale, signal }: BoardOptions,
  liveInPdf: (layer: TextLayer) => boolean,
): Promise<{ svg: string; entries: ReportEntry[] }> {
  const board = boardWithoutCharts(artboardForLocale(source, locale), locale);
  const notes = new Map<string, DesignNote[]>();
  const note = (layer: CalqoLayer, ...added: DesignNote[]) =>
    notes.set(layer.id, [...(notes.get(layer.id) ?? []), ...added]);
  const raster = new Set<string>();
  const order: CalqoLayer[] = [];

  const outline = async (layer: TextLayer): Promise<CalqoLayer> => {
    const detail = layer.style.fontFamily;
    if (isPlainText(layer) && resolveLocaleValue(layer.text, locale).trim())
      try {
        const { nodes, fill, stroke, fillRule } = await operate(
          [layer],
          'convert',
          locale,
        );
        if (nodes.length) {
          const { id, name, opacity, visible, locked, blendMode, layerMask } =
            layer;
          note(layer, { code: 'exportText', outcome: 'converted', detail });
          return {
            id,
            name,
            opacity,
            visible,
            locked,
            blendMode,
            layerMask,
            effects: layer.effects,
            type: 'shape',
            shape: 'path',
            ...pathBox(nodes),
            fill,
            stroke,
            fillRule,
          };
        }
      } catch {
        // Too large to trace. The picture below still shows it.
      }
    raster.add(layer.id);
    return layer;
  };
  const visit = async (layers: CalqoLayer[]): Promise<CalqoLayer[]> => {
    const out: CalqoLayer[] = [];
    for (const layer of layers) {
      signal.throwIfAborted();
      // Hidden layers and mask outlines come along only as far as they show.
      if (!layer.visible) {
        out.push(layer);
        continue;
      }
      order.push(layer);
      if (layer.type === 'image' || layer.type === 'svg') {
        if (!(await assetStorage.getAssetBlob(layer.assetId)))
          note(layer, {
            code: 'missingImage',
            outcome: 'skipped',
            detail: layer.name,
          });
      }
      if (layer.type === 'group')
        out.push({ ...layer, children: await visit(layer.children) });
      else if (
        layer.type === 'text' &&
        (text === 'paths' || (format === 'pdf' && !liveInPdf(layer)))
      ) {
        // An outline has its own box, which would move a mask tied to the old one.
        const { layerMask, rotation } = layer;
        if (layerMask && (rotation || layerMask.kind !== 'clip')) {
          raster.add(layer.id);
          out.push(layer);
        } else out.push(await outline(layer));
      } else if (
        layer.type === 'list' &&
        (text === 'paths' || format === 'pdf')
      ) {
        raster.add(layer.id);
        out.push(layer);
      } else {
        if (layer.type === 'text' || layer.type === 'list')
          if (format === 'svg')
            note(layer, {
              code: 'exportFont',
              outcome: 'converted',
              detail: layer.style.fontFamily,
            });
        out.push(layer);
      }
    }
    return out;
  };
  const layers = await visit(board.layers);
  let count = 0;
  const { svg } = await exportArtboardSvg({ ...board, layers }, locale, {
    pixelRatio: Math.min(2, 4096 / Math.max(board.width, board.height)),
    // Editors ignore embedded web fonts.
    embedFonts: false,
    raster: (layer) => raster.has(layer.id),
    onRaster: (layer) =>
      note(layer, { code: 'exportRaster', outcome: 'rasterized' }),
    attributes: (layer) =>
      ` id="layer${++count}" inkscape:label="${escapeMarkup(layer.name)}"${layer.type === 'group' ? ' inkscape:groupmode="layer"' : ''}`,
  });
  signal.throwIfAborted();
  return {
    svg: finish(svg, `b${index + 1}-`),
    entries: reportOn(source, order, notes),
  };
}

const reportOn = (
  board: CalqoArtboard,
  layers: CalqoLayer[],
  notes: Map<string, DesignNote[]>,
): ReportEntry[] =>
  layers.map((layer) => {
    const own = notes.get(layer.id) ?? [];
    return {
      layerId: layer.id,
      artboardId: board.id,
      name: layer.name,
      outcome: own.some((n) => n.outcome === 'skipped')
        ? 'skipped'
        : own.some((n) => n.outcome === 'rasterized')
          ? 'rasterized'
          : own.length
            ? 'converted'
            : 'editable',
      notes: own,
    };
  });

/** Vector artwork embedded as a picture would be locked in the other app, so
 * put its shapes in the file. */
function inlineVectors(root: Element, prefix: string) {
  let count = 0;
  for (const image of [...root.querySelectorAll('image')]) {
    const href = image.getAttribute('href') ?? '';
    if (!href.startsWith('data:image/svg+xml')) continue;
    const at = href.indexOf(',') + 1;
    const markup = href.slice(0, at).endsWith(';base64,')
      ? new TextDecoder().decode(
          Uint8Array.from(atob(href.slice(at)), (char) => char.charCodeAt(0)),
        )
      : decodeURIComponent(href.slice(at));
    const found = parseSvgRoot(sanitizeSvg(markup));
    if (!found) continue;
    const { viewBox, frame } = readSvgViewport(found);
    const box = viewBox ?? frame;
    const nested = root.ownerDocument.importNode(found, true);
    scopeIds(nested, `${prefix}art${++count}-`);
    for (const name of ['x', 'y', 'width', 'height', 'preserveAspectRatio']) {
      const value = image.getAttribute(name);
      if (value) nested.setAttribute(name, value);
    }
    nested.setAttribute(
      'viewBox',
      `${box.x} ${box.y} ${box.width} ${box.height}`,
    );
    image.replaceWith(nested);
  }
}

function scopeIds(root: Element, prefix: string) {
  for (const element of [root, ...root.querySelectorAll('*')])
    for (const attribute of element.attributes) {
      const { localName: name, value } = attribute;
      if (name === 'id') attribute.value = prefix + value;
      else if (name === 'href' && value.startsWith('#'))
        attribute.value = `#${prefix}${value.slice(1)}`;
      else if (value.includes('url('))
        attribute.value = value.replace(
          /url\(\s*(['"]?)#([^'")]+)\1\s*\)/g,
          (_, _quote, id: string) => `url(#${prefix}${id})`,
        );
    }
}

/** Give every ID a prefix, so boards can share one document, and write text on
 * the alphabetic baseline, the only one that all editors support. */
function finish(svg: string, prefix: string): string {
  const root = parseSvgRoot(
    svg.replace('<svg ', `<svg xmlns:inkscape="${INKSCAPE}" `),
  );
  if (!root) throw new Error('The SVG export is not valid.');
  scopeIds(root, prefix);
  inlineVectors(root, prefix);
  const inherited = (element: Element, name: string) =>
    element.closest(`[${name}]`)?.getAttribute(name) ?? '';
  for (const text of root.querySelectorAll('text')) {
    if (inherited(text, 'dominant-baseline') !== 'central') continue;
    const shift = middleShift({
      family: inherited(text, 'font-family'),
      size: svgLength(inherited(text, 'font-size')) || 16,
      weight: Number(inherited(text, 'font-weight')) || 400,
      italic: inherited(text, 'font-style') === 'italic',
    });
    const lines = [...text.querySelectorAll('tspan[y]')];
    for (const line of lines.length ? lines : [text])
      line.setAttribute(
        'y',
        String(round((Number(line.getAttribute('y')) || 0) + shift)),
      );
    text.removeAttribute('dominant-baseline');
  }
  for (const element of root.querySelectorAll('[dominant-baseline]'))
    element.removeAttribute('dominant-baseline');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(root)}`;
}

/** Masks and effects that PDF paths cannot express are drawn as pictures. Note
 * that on the layer they belong to. */
function markPictures(
  nodes: DesignNode[],
  entries: ReportEntry[],
  parent?: ReportEntry,
) {
  for (const node of nodes) {
    const entry =
      (node.name && entries.find((e) => e.name === node.name)) || parent;
    if (node.kind === 'group') markPictures(node.children, entries, entry);
    if (node.kind !== 'picture' || !entry) continue;
    if (entry.outcome === 'rasterized' || entry.outcome === 'skipped') continue;
    entry.outcome = 'rasterized';
    entry.notes = [
      ...entry.notes,
      { code: 'exportRaster', outcome: 'rasterized' },
    ];
  }
}

/** Artboards for another design app: one SVG or Photoshop file each, or one PDF
 * or Figma package with a page for each. The project is only read. */
export async function exportEditable(
  project: CalqoProject,
  boards: CalqoArtboard[],
  { locales, ...options }: EditableOptions,
): Promise<EditableExport> {
  // A board that was never shown may use fonts that are not loaded yet.
  await loadCanvasFontFaces(boards.flatMap(collectCanvasFontFaces));
  if (locales.length === 1)
    return exportLocale(project, boards, { ...options, locale: locales[0] });
  const all: EditableExport = { files: [], entries: [] };
  for (const locale of locales) {
    const { files, entries } = await exportLocale(project, boards, {
      ...options,
      locale,
    });
    all.files.push(
      ...files.map((file) => ({ ...file, name: `${locale}/${file.name}` })),
    );
    all.entries.push(
      ...entries.map((entry) => ({
        ...entry,
        name: `${entry.name} (${locale})`,
      })),
    );
  }
  return all;
}

async function exportLocale(
  project: CalqoProject,
  boards: CalqoArtboard[],
  options: BoardOptions,
): Promise<EditableExport> {
  const { format, signal, locale } = options;
  const entries: ReportEntry[] = [];
  const base = slugifyFileName(project.name);
  if (format === 'figma') {
    const [{ writeFigma }, { PACKAGE_EXTENSION }] = await Promise.all([
      import('@/editor/figma/toFigma'),
      import('@/editor/figma/version'),
    ]);
    const made = await writeFigma(project, boards, locale, signal);
    return {
      files: [{ name: `${base}${PACKAGE_EXTENSION}`, blob: made.blob }],
      entries: made.entries,
    };
  }
  if (SKETCH_READY && format === 'sketch') {
    const { writeSketchFile } = await import('@/editor/sketch/toSketch');
    const made = await writeSketchFile(project, boards, locale, signal);
    return {
      files: [{ name: `${base}.sketch`, blob: made.blob }],
      entries: made.entries,
    };
  }
  if (format !== 'pdf') {
    const files: EditableExport['files'] = [];
    const used = new Set<string>();
    for (const [i, board] of boards.entries()) {
      let blob: Blob;
      if (format === 'psd') {
        const { boardPsd } = await import('./psdWrite');
        const notes = new Map<string, DesignNote[]>();
        const order: CalqoLayer[] = [];
        blob = await boardPsd(board, {
          locale,
          signal,
          liveText:
            options.text === 'live' &&
            (PSD_TEXT_CHECKED || import.meta.env.DEV),
          visit: (layer) => order.push(layer),
          note: (layer, added) =>
            notes.set(layer.id, [...(notes.get(layer.id) ?? []), added]),
        });
        entries.push(...reportOn(board, order, notes));
      } else {
        const result = await boardSvg(board, i, options, () => true);
        entries.push(...result.entries);
        blob = new Blob([result.svg], { type: 'image/svg+xml' });
      }
      const stem =
        boards.length > 1 ? `${base}-${slugifyFileName(board.name)}` : base;
      const name = used.has(stem) ? `${stem}-${i + 1}` : stem;
      used.add(name);
      files.push({
        name: `${name}.${format}`,
        blob,
      });
    }
    return { files, entries };
  }

  const { PdfWriter } = await import('./pdfWrite');
  const writer = await PdfWriter.create(options.text === 'live');
  for (const [i, board] of boards.entries()) {
    const { svg, entries: own } = await boardSvg(board, i, options, (layer) =>
      writer.canWrite(layer, locale),
    );
    const source = await openSvg(svg, board.name);
    const page = await source.read(0, { appearance: false, scale: 1, signal });
    markPictures(page.nodes, own);
    entries.push(...own);
    await writer.addPage(page, signal);
    source.close();
  }
  return {
    files: [{ name: `${base}.pdf`, blob: await writer.save() }],
    entries,
  };
}
