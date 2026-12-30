import type { WindowAdapter } from './WindowAdapter';

export const browserWindowAdapter: WindowAdapter = {
  // The browser draws its own chrome; there is no window appearance to set.
  async setTheme() {},
  onSmartZoom: () => () => {},
  async openWindow({ projectId } = {}) {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('window', 'new');
    if (projectId) url.searchParams.set('open', projectId);
    // A tab of its own, with its own process. It returns nothing to keep.
    window.open(url, '_blank', 'noopener');
    return true;
  },
  async openPlayback(source) {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('playback', source);
    const opened = window.open(
      url,
      'calqo-playback',
      'popup,width=960,height=640',
    );
    opened?.focus();
    return !!opened;
  },
  // A page cannot come to the front by itself.
  async focus() {
    return false;
  },
  async toggleFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen?.();
  },
  async setTitle(title) {
    document.title = title;
  },
  async close() {
    window.close();
  },
};
