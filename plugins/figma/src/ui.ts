import { PackageError, readPackage } from '@/editor/figma/archive';
import { PACKAGE_EXTENSION } from '@/editor/figma/version';
import { CANCELLED, type ToCode, type ToWindow } from './messages';
import { packDesign } from './pack';
import { text } from './strings';

/** The plugin's window. */

const find = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const save = find<HTMLButtonElement>('save');
const open = find<HTMLButtonElement>('open');
const cancel = find<HTMLButtonElement>('cancel');
const file = find<HTMLInputElement>('file');
const status = find('status');

const tell = (message: ToCode) =>
  parent.postMessage({ pluginMessage: message }, '*');

let count = 0;
let busy = false;
function show(message: string, working = false) {
  busy = working;
  status.textContent = message;
  cancel.hidden = !working;
  open.disabled = working;
  save.disabled = working || !count;
}
const failed = (error: unknown) =>
  show(
    error instanceof PackageError
      ? text(error.code)
      : text('failed', {
          message: error instanceof Error ? error.message : '',
        }),
  );

async function measure(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  bitmap.close();
  return { width, height };
}

async function receive(message: ToWindow) {
  if (message.type === 'selection') {
    count = message.count;
    find('selection').textContent = text(
      count === 0 ? 'none' : count === 1 ? 'one' : 'many',
      { count },
    );
    save.disabled = busy || !count;
  }
  if (message.type === 'read') {
    const { manifest, images, renders } = message;
    const { bytes } = await packDesign(manifest, images, renders, measure);
    // Cancelled while the pictures were read.
    if (!busy) return;
    const { name } =
      manifest.pages.length === 1 ? manifest.pages[0].node : manifest.file;
    const link = document.createElement('a');
    link.download = `${name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'design'}${PACKAGE_EXTENSION}`;
    link.href = URL.createObjectURL(
      new Blob([bytes], { type: 'application/zip' }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    show(text('saved', { name: link.download }));
  }
  if (message.type === 'built') {
    const { frames, fonts, plain } = message.report;
    show(
      [
        text('built', { count: frames }),
        ...(fonts.length ? [text('fonts', { names: fonts.join(', ') })] : []),
        ...(plain.length ? [text('plain', { names: plain.join(', ') })] : []),
      ].join('\n'),
    );
  }
  if (message.type === 'failed')
    show(
      message.message === CANCELLED
        ? text('cancelled')
        : text('failed', { message: message.message }),
    );
}

document.documentElement.lang = navigator.language;
for (const node of document.querySelectorAll<HTMLElement>('[data-text]'))
  node.textContent = text(node.dataset.text as Parameters<typeof text>[0]);

window.onmessage = ({ data }: MessageEvent) => {
  if (data?.pluginMessage)
    void receive(data.pluginMessage as ToWindow).catch(failed);
};
save.onclick = () => {
  show(text('reading'), true);
  tell({ type: 'save' });
};
cancel.onclick = () => {
  tell({ type: 'cancel' });
  show(text('cancelled'));
};
open.onclick = () => file.click();
file.onchange = async () => {
  const chosen = file.files?.[0];
  file.value = '';
  if (!chosen) return;
  try {
    const { manifest, images } = readPackage(
      new Uint8Array(await chosen.arrayBuffer()),
    );
    if (manifest.from === 'figma') return show(text('fromFigma'));
    show(text('building'), true);
    tell({ type: 'build', manifest, images: [...images] });
  } catch (error) {
    failed(error);
  }
};
