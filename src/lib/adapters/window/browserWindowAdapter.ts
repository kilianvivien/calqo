import type { WindowAdapter } from './WindowAdapter';

export const browserWindowAdapter: WindowAdapter = {
  // The browser draws its own chrome; there is no window appearance to set.
  async setTheme() {},
  onSmartZoom: () => () => {},
};
