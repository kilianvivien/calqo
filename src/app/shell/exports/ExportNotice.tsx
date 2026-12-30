import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clapperboard, LoaderCircle, X } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import {
  resumeExports,
  useExportQueue,
} from '@/editor/export/queue/exportQueue';
import { useUiStore } from '@/lib/state/uiStore';

/** Says how the export queue is doing while its window is closed. */
export function ExportNotice({ className }: { className: string }) {
  const { t } = useTranslation('editor');
  const { jobs, current, paused } = useExportQueue();
  const open = useUiStore((s) => s.toolDialog?.kind === 'exports');
  const waiting = jobs.filter((job) => job.status === 'waiting').length;
  const ended = jobs.filter((job) => job.status !== 'waiting' && !job.savedAt);
  const failed = ended.filter((job) => job.status === 'failed').length;

  // A result shows until the person closes it or opens the queue.
  const result = `${paused && waiting}:${ended.map(({ id }) => id).join()}`;
  const [seen, setSeen] = useState('');
  useEffect(() => {
    if (open && !current) setSeen(result);
  }, [open, current, result]);

  const running = current !== null && !paused;
  if (open || !jobs.length) return null;
  if (!running && (seen === result || (!waiting && !ended.length))) return null;

  const total = waiting + ended.length;
  const text = running
    ? t('exports.notice.running', {
        done: Math.min(ended.length + 1, total),
        total,
      })
    : waiting
      ? t('exports.notice.waiting', { count: waiting })
      : failed
        ? t('exports.notice.failed', { count: failed })
        : t('exports.notice.ready', { count: ended.length });
  return (
    <div role="status" className={className}>
      {running ? (
        <LoaderCircle
          size={15}
          aria-hidden="true"
          className="shrink-0 animate-spin text-[var(--calqo-accent)]"
        />
      ) : (
        <Clapperboard
          size={15}
          aria-hidden="true"
          className="shrink-0 text-[var(--calqo-accent)]"
        />
      )}
      <span>{text}</span>
      {!running && waiting > 0 && (
        <GlassButton
          variant="primary"
          className="h-7 px-2.5 text-[12px]"
          onClick={resumeExports}
        >
          {t('exports.resume')}
        </GlassButton>
      )}
      <GlassButton
        className="h-7 px-2.5 text-[12px]"
        onClick={() => useUiStore.getState().setToolDialog({ kind: 'exports' })}
      >
        {t('exports.notice.show')}
      </GlassButton>
      {!running && (
        <GlassIconButton
          label={t('exports.notice.close')}
          onClick={() => setSeen(result)}
        >
          <X size={14} />
        </GlassIconButton>
      )}
    </div>
  );
}
