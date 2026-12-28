import {
  loadExportQueue,
  setExportHooks,
} from '@/editor/export/queue/exportQueue';
import { desktop } from '@/lib/adapters';
import i18n from '@/lib/i18n';

/** An export this short ends before anyone looks away. */
const WORTH_TELLING_MS = 15_000;

/** Bring back the queue of the last session, and tell the person when a long
 * export ends while they are in another app. */
export function installExportSession(): () => void {
  setExportHooks({
    onLong: () =>
      void desktop.allowNotifications().catch((error: unknown) => {
        console.warn('[Calqo] notifications are unavailable', error);
      }),
    onEnd({ done, failed, ms }) {
      if (ms < WORTH_TELLING_MS || document.hasFocus()) return;
      void desktop
        .notify(
          i18n.t('exports.notify.title', { ns: 'editor' }),
          failed
            ? i18n.t('exports.notice.failed', { ns: 'editor', count: failed })
            : i18n.t('exports.notice.ready', { ns: 'editor', count: done }),
        )
        .catch((error: unknown) =>
          console.warn('[Calqo] the notification failed', error),
        );
    },
  });
  void loadExportQueue().catch((error: unknown) =>
    console.warn('[Calqo] the export queue could not be read', error),
  );
  return () => setExportHooks({});
}
