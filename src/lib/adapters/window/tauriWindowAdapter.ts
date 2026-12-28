import { listenHere } from '@/lib/platform/tauriEvents';
import { rememberWindow } from '@/lib/platform/windowSession';
import type { WindowAdapter } from './WindowAdapter';

async function invoke<T = void>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(command, args);
}

const current = async () =>
  (await import('@tauri-apps/api/window')).getCurrentWindow();

export const tauriWindowAdapter: WindowAdapter = {
  setDocumentEdited: (edited) => invoke('set_document_edited', { edited }),
  async onReviewClose(listener) {
    return listenHere<boolean>('calqo-review-close', listener);
  },
  finishQuit: () => invoke('finish_quit'),
  finishClose: () => invoke('finish_close'),
  countWindows: () => invoke<number>('count_windows'),
  async setTheme(theme) {
    await (await current()).setTheme(theme);
  },
  onSmartZoom(listener) {
    const pending = listenHere('calqo-smart-zoom', listener);
    pending.catch((error: unknown) =>
      console.warn('[Calqo] Smart zoom is unavailable.', error),
    );
    return () => void pending.then((dispose) => dispose()).catch(() => {});
  },
  async openWindow({ projectId, id } = {}) {
    const label = id ?? `doc-${crypto.randomUUID()}`;
    await invoke('open_document_window', { label, project: projectId });
    rememberWindow(label);
    return true;
  },
  async openPlayback(source) {
    await invoke('open_playback_window', { source });
    return true;
  },
  async focus() {
    const window = await current();
    await window.unminimize();
    await window.setFocus();
    return true;
  },
  async toggleFullscreen() {
    const window = await current();
    await window.setFullscreen(!(await window.isFullscreen()));
  },
  async setTitle(title) {
    await (await current()).setTitle(title);
  },
  onFront: (listener) => listenHere('calqo-front', listener),
  async close() {
    await (await current()).close();
  },
};
