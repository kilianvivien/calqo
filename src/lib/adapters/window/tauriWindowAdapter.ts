import type { WindowAdapter } from './WindowAdapter';

export const tauriWindowAdapter: WindowAdapter = {
  async setDocumentEdited(edited) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_document_edited', { edited });
  },
  async onReviewClose(listener) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('calqo-review-close', listener);
  },
  async finishQuit() {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('finish_quit');
  },
  async setTheme(theme) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setTheme(theme);
  },
  onSmartZoom(listener) {
    const pending = import('@tauri-apps/api/event').then(({ listen }) =>
      listen('calqo-smart-zoom', listener),
    );
    pending.catch((error: unknown) =>
      console.warn('[Calqo] Smart zoom is unavailable.', error),
    );
    return () => void pending.then((dispose) => dispose()).catch(() => {});
  },
};
