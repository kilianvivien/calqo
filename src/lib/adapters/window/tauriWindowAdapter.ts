import type { WindowAdapter } from './WindowAdapter';

export const tauriWindowAdapter: WindowAdapter = {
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
