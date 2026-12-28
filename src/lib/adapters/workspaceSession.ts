import { windowStorage } from '@/lib/platform/windowSession';

// Synchronous so the last view can be flushed on pagehide, even offline. Each
// window has its own.
export const workspaceSession = {
  read<T>(key: string): T | null {
    try {
      return JSON.parse(windowStorage.get('calqo-session-' + key) ?? 'null');
    } catch {
      return null;
    }
  },
  write(key: string, value: unknown) {
    windowStorage.set('calqo-session-' + key, JSON.stringify(value));
  },
};
