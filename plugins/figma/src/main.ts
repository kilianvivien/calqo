import { PACKAGE_FORMAT, PACKAGE_VERSION } from '@/editor/figma/version';
import type { FigManifest } from '@/editor/figma/format';
import { buildPackage } from './build';
import { CANCELLED, type ToCode, type ToWindow } from './messages';
import { Reader } from './read';

/** The part of the plugin that Figma runs in the document. */

const RENDER = 1600;
const tell = (message: ToWindow) => figma.ui.postMessage(message);

let cancelled = false;
const check = () => {
  if (cancelled) throw new Error(CANCELLED);
};

/** Tells this file from others, so that a frame that comes back is matched
 * with the artboard it became. Figma does not give plugins the file's own ID. */
function fileId(): string {
  const known = figma.root.getPluginData('calqo-file');
  if (known) return known;
  let id = '';
  while (id.length < 24) id += Math.random().toString(36).slice(2);
  id = id.slice(0, 24);
  figma.root.setPluginData('calqo-file', id);
  return id;
}

const selected = () =>
  figma.currentPage.selection.filter((node) => node.type !== 'SLICE');

async function save() {
  // In the order they are seen, not the order they were clicked.
  const frames = selected()
    .slice()
    .sort((a, b) => {
      const [p, q] = [a.absoluteTransform, b.absoluteTransform];
      return p[1][2] - q[1][2] || p[0][2] - q[0][2];
    });
  const reader = new Reader(undefined, check);
  const pages: FigManifest['pages'] = [];
  const renders: Uint8Array[] = [];
  for (const frame of frames) {
    pages.push(await reader.page(frame));
    check();
    const { width, height } = frame;
    const scale = Math.min(1, RENDER / Math.max(width, height));
    renders.push(
      await frame.exportAsync({
        format: 'PNG',
        constraint: { type: 'SCALE', value: scale },
        contentsOnly: true,
      }),
    );
  }
  const images: [string, Uint8Array][] = [];
  for (const [name, load] of Array.from(reader.images)) {
    check();
    images.push([name, await load()]);
  }
  check();
  tell({
    type: 'read',
    images,
    renders,
    manifest: {
      format: PACKAGE_FORMAT,
      version: PACKAGE_VERSION,
      from: 'figma',
      created: new Date().toISOString(),
      file: { id: fileId(), name: figma.root.name },
      pages,
      components: Array.from(reader.components.values()),
      variables: Array.from(reader.variables.values()),
      images: {},
    },
  });
}

let busy = false;
async function run(task: () => Promise<void>) {
  if (busy) return;
  busy = true;
  cancelled = false;
  try {
    await task();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== CANCELLED) console.error('[Calqo]', message);
    tell({ type: 'failed', message });
  } finally {
    busy = false;
  }
}

const count = () => tell({ type: 'selection', count: selected().length });

figma.showUI(__html__, { width: 340, height: 440, themeColors: true });
figma.on('selectionchange', count);
figma.on('currentpagechange', count);
figma.ui.onmessage = (message: ToCode) => {
  if (message.type === 'cancel') cancelled = true;
  if (message.type === 'save') void run(save);
  if (message.type === 'build')
    void run(async () => {
      const report = await buildPackage(
        message.manifest,
        new Map(message.images),
        check,
      );
      tell({ type: 'built', report });
    });
};
count();
