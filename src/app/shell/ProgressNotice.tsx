import { useTranslation } from 'react-i18next';
import { LoaderCircle } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { useProgressStore } from '@/lib/state/progressStore';
import { ExportNotice } from './exports/ExportNotice';

const PILL =
  'glass glass-strong pointer-events-auto flex items-center gap-3 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] px-4 py-2.5 text-[12.5px] text-[var(--calqo-text)] shadow-[0_12px_32px_rgba(0,0,0,0.28)]';

/** What the app is working on, with Cancel where the work can be stopped, and
 * the export queue. */
export function ProgressNotice() {
  const { t } = useTranslation('common');
  const job = useProgressStore((s) => s.jobs.at(-1));
  return (
    <>
      {/* Exports take a while, so their notice stays clear of the controls and
          goes under open windows. */}
      <div className="pointer-events-none fixed inset-x-0 top-14 z-40 flex justify-center px-3 max-md:top-32">
        <ExportNotice className={PILL} />
      </div>
      {job && (
        <div className="pointer-events-none fixed inset-x-0 bottom-12 z-[110] flex justify-center px-3">
          <div role="status" className={PILL}>
            <LoaderCircle
              size={15}
              aria-hidden="true"
              className="shrink-0 animate-spin text-[var(--calqo-accent)]"
            />
            {t(`progress.${job.kind}`)}
            {job.cancel && (
              <GlassButton
                className="h-7 px-2 text-[12px]"
                onClick={job.cancel}
              >
                {t('actions.cancel')}
              </GlassButton>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Stands in for a part of the app whose code is still loading, so a click
 * always gets an answer. */
export function LoadingNote() {
  const { t } = useTranslation('common');
  return (
    <div className="loading-note pointer-events-none fixed inset-x-0 bottom-12 z-[110] flex justify-center px-3">
      <div role="status" className={PILL}>
        <LoaderCircle
          size={15}
          aria-hidden="true"
          className="shrink-0 animate-spin text-[var(--calqo-accent)]"
        />
        {t('progress.loading')}
      </div>
    </div>
  );
}
