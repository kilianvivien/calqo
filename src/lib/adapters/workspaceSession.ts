// Synchronous so the last view can be flushed on pagehide, even offline.
export const workspaceSession = {
  read<T>(key: string): T | null {
    try {
      return JSON.parse(localStorage.getItem('calqo-session-' + key) ?? 'null');
    } catch {
      return null;
    }
  },
  write(key: string, value: unknown) {
    try {
      localStorage.setItem('calqo-session-' + key, JSON.stringify(value));
    } catch {
      // Private browsing or a full store must not prevent editing.
    }
  },
};
