import type { WindowAdapter } from './WindowAdapter';

export const tauriWindowAdapter: WindowAdapter = {
  async setTheme(theme) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setTheme(theme);
  },
};
