import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import {
  GlassButton,
  GlassIconButton,
  ModalHeader,
  ModalOverlay,
} from '@/components/glass';
import {
  pauseExports,
  removeExports,
  resumeExports,
  retryExport,
  saveExports,
  useExportQueue,
  type ExportJob,
} from '@/editor/export/queue/exportQueue';
import { MOTION_FORMATS } from '@/editor/export/queue/motionFormats';
import { localeLabel } from '@/editor/i18n-content/contentLocaleService';
import { desktop } from '@/lib/adapters';
import { isAbort } from '@/lib/state/progressStore';
import { useUiStore } from '@/lib/state/uiStore';

function fileSize(bytes: number, language: string): string {
  const mega = bytes >= 1e6;
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: mega ? 'megabyte' : 'kilobyte',
    maximumFractionDigits: mega ? 1 : 0,
  }).format(bytes / (mega ? 1e6 : 1e3));
}

/** The export queue: progress, the real size of finished files, and saving. */
export function ExportQueueDialog() {
  const { t, i18n } = useTranslation('editor');
  const open = useUiStore((s) => s.toolDialog?.kind === 'exports');
  const { jobs, current, paused } = useExportQueue();
  const close = useCallback(
    () => useUiStore.getState().setToolDialog(null),
    [],
  );
  const [saving, setSaving] = useState<string[]>([]);
  const [error, setError] = useState(false);
  /** The next archive of a large batch, waiting for a click. */
  const [part, setPart] = useState<{ part: number; save: () => void } | null>(
    null,
  );

  const done = jobs.filter((job) => job.status === 'done');
  const waiting = jobs.filter((job) => job.status === 'waiting');

  const save = async (list: ExportJob[]) => {
    setSaving(list.map(({ id }) => id));
    setError(false);
    try {
      await saveExports(list, {
        signal: new AbortController().signal,
        beforePart: (number) =>
          new Promise((resolve) => {
            setPart({
              part: number,
              save: () => {
                setPart(null);
                resolve();
              },
            });
          }),
      });
    } catch (reason) {
      if (!isAbort(reason)) {
        console.error('[Calqo] exported files could not be saved', reason);
        setError(true);
      }
    } finally {
      setSaving([]);
    }
  };

  const state = (job: ExportJob) => {
    if (job.status === 'failed') return t(`exports.errors.${job.error!}`);
    if (job.status === 'done')
      return [
        `${job.width} × ${job.height}`,
        fileSize(job.bytes ?? 0, i18n.language),
        ...(job.savedAt ? [t('exports.saved')] : []),
      ].join(' · ');
    if (current?.id === job.id)
      return t('exports.drawing', {
        percent: Math.round(current.fraction * 100),
      });
    return t(paused ? 'exports.paused' : 'exports.waiting');
  };

  return (
    <ModalOverlay
      open={open}
      onClose={close}
      labelledBy="exports-title"
      className="flex max-h-[88vh] w-[min(560px,100%)] flex-col p-5"
    >
      <ModalHeader
        id="exports-title"
        title={t('exports.title')}
        subtitle={t('exports.subtitle')}
        onClose={close}
      />
      {jobs.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-[var(--calqo-text-3)]">
          {t('exports.empty')}
        </p>
      ) : (
        <ul className="calqo-scroll min-h-0 flex-1 divide-y divide-[var(--calqo-divider)] overflow-y-auto">
          {jobs.map((job) => (
            <li key={job.id} className="flex items-center gap-3 py-2.5 pr-1">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-medium text-[var(--calqo-text)]">
                  {job.title}
                  <span className="font-normal text-[var(--calqo-text-2)]">
                    {' · '}
                    {MOTION_FORMATS[job.format].label}
                    {' · '}
                    {localeLabel(job.locale, i18n.language)}
                  </span>
                </p>
                <p
                  className={
                    'text-[11.5px] tabular-nums ' +
                    (job.status === 'failed'
                      ? 'text-[var(--calqo-danger,#d33)]'
                      : 'text-[var(--calqo-text-3)]')
                  }
                >
                  {state(job)}
                </p>
                {current?.id === job.id && (
                  <div
                    role="progressbar"
                    aria-label={job.name}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(current.fraction * 100)}
                    className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--calqo-track)]"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--calqo-accent)]"
                      style={{ width: `${current.fraction * 100}%` }}
                    />
                  </div>
                )}
              </div>
              {job.status === 'done' && job.savedPath && (
                <GlassButton
                  variant="ghost"
                  className="h-7 px-2 text-[12px]"
                  onClick={() => void desktop.reveal(job.savedPath!)}
                >
                  {t('export.reveal')}
                </GlassButton>
              )}
              {job.status === 'done' && (
                <GlassButton
                  className="h-7 px-2.5 text-[12px]"
                  aria-label={t('exports.saveFile', { name: job.name })}
                  loading={saving.length === 1 && saving[0] === job.id}
                  disabled={saving.length > 0}
                  onClick={() => void save([job])}
                >
                  {t('exports.save')}
                </GlassButton>
              )}
              {job.status === 'failed' && (
                <GlassIconButton
                  label={t('exports.retry')}
                  onClick={() => void retryExport(job.id)}
                >
                  <RotateCcw size={14} />
                </GlassIconButton>
              )}
              <GlassIconButton
                label={t('exports.remove', { name: job.name })}
                disabled={saving.includes(job.id)}
                onClick={() => void removeExports([job.id])}
              >
                <X size={14} />
              </GlassIconButton>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[12px] text-[var(--calqo-text)]">
          {t('exports.saveFailed')}
        </p>
      )}
      {jobs.length > 0 && (
        <footer className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <GlassButton
            variant="ghost"
            disabled={saving.length > 0}
            onClick={() => void removeExports(jobs.map(({ id }) => id))}
          >
            <Trash2 size={14} />
            {t('exports.clear')}
          </GlassButton>
          <div className="flex items-center gap-2">
            {waiting.length > 0 && (
              <GlassButton onClick={paused ? resumeExports : pauseExports}>
                {paused ? <Play size={14} /> : <Pause size={14} />}
                {t(paused ? 'exports.resume' : 'exports.pause')}
              </GlassButton>
            )}
            {part ? (
              <GlassButton variant="primary" onClick={part.save}>
                <Download size={14} />
                {t('export.savePart', { part: part.part })}
              </GlassButton>
            ) : (
              done.length > 1 && (
                <GlassButton
                  variant="primary"
                  loading={saving.length > 1}
                  disabled={saving.length > 0}
                  onClick={() => void save(done)}
                >
                  {saving.length < 2 && <Download size={14} />}
                  {t('exports.saveAll', { count: done.length })}
                </GlassButton>
              )
            )}
          </div>
        </footer>
      )}
    </ModalOverlay>
  );
}
