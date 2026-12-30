import {
  leaveExports,
  loadExportQueue,
  setExportHooks,
  useExportQueue,
} from '@/editor/export/queue/exportQueue';
import { MOTION_FORMATS } from '@/editor/export/queue/motionFormats';
import { desktop, windowLink } from '@/lib/adapters';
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
  const load = () =>
    void loadExportQueue().catch((error: unknown) =>
      console.warn('[Calqo] the export queue could not be read', error),
    );
  // One window shows what the last session, or a closed window, left behind.
  const stop = windowLink.whenFirst('exports', () => {
    load();
    return windowLink.listen(({ type }) => {
      // Its locks end a moment after the message.
      if (type === 'exportsLeft') setTimeout(load, 500);
    });
  });
  // The Dock icon's menu lists what is not finished.
  let listed = '';
  const listInDock = () => {
    const { jobs, current } = useExportQueue.getState();
    const lines = jobs
      .filter((job) => job.status === 'waiting')
      .map((job) => {
        const name = `${job.title} · ${MOTION_FORMATS[job.format].label}`;
        // Tens are enough for a menu that shows one moment.
        return current?.id === job.id
          ? `${name} · ${Math.floor(current.fraction * 10) * 10} %`
          : name;
      });
    if (lines.join('\n') === listed) return;
    listed = lines.join('\n');
    void desktop.setDockExports(lines).catch(() => undefined);
  };
  const stopDock = useExportQueue.subscribe(listInDock);
  window.addEventListener('pagehide', leaveExports);
  return () => {
    window.removeEventListener('pagehide', leaveExports);
    stop();
    stopDock();
    setExportHooks({});
  };
}
