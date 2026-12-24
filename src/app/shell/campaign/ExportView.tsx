import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import {
  recordCampaignFiles,
  saveCampaignOutput,
} from '@/editor/commands/campaignCommands';
import {
  exportCampaign,
  trackFiles,
  type TrackedFile,
} from '@/editor/campaign/exportCampaign';
import {
  campaignFiles,
  outputOf,
  TOKENS,
  type FileState,
  type Output,
} from '@/editor/campaign/files';
import { isArtboardAnimatable } from '@/editor/export/animationExportReadiness';
import { files as fileAdapter } from '@/lib/adapters';
import type { CalqoProject, Campaign } from '@/lib/schema';
import { fieldClass } from '@/app/shell/fieldClass';

/** Exports the posts, and shows for each file whether it is up to date. */
export function ExportView({
  project,
  campaign,
  onBusy,
  onBack,
}: {
  project: CalqoProject;
  campaign: Campaign;
  /** The dialog stays open while files are written. */
  onBusy: (busy: boolean) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation('editor');
  const output = useMemo(
    () => outputOf(project, campaign),
    [project, campaign],
  );
  const files = useMemo(
    () => campaignFiles(project, campaign, output),
    [project, campaign, output],
  );
  const [tracked, setTracked] = useState<TrackedFile[] | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void trackFiles(project, campaign, files, output, abort.signal)
      .then(setTracked)
      .catch(() => {});
    return () => abort.abort();
  }, [project, campaign, files, output]);

  const [run, setRun] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState('');
  const [part, setPart] = useState<(() => void) | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const set = (patch: Partial<Output>) =>
    saveCampaignOutput(project.id, campaign.id, { ...output, ...patch });
  const by = (...states: FileState[]) =>
    tracked?.filter(({ state }) => states.includes(state)) ?? [];
  const open = by('pending', 'failed', 'stale');
  const renamed = files.filter((file) => file.renamed).length;
  const moving = files.some(({ board }) => isArtboardAnimatable(board));

  const start = async (list: TrackedFile[]) => {
    if (!tracked || !list.length) return;
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    setNote('');
    setRun({ done: 0, total: list.length });
    onBusy(true);
    let saved = 0;
    try {
      const result = await exportCampaign({
        project,
        campaign,
        output,
        files: tracked,
        only: new Set(list.map(({ file }) => file.key)),
        signal,
        onProgress: (done) => setRun({ done, total: list.length }),
        onResults(results) {
          saved += Object.values(results).filter(
            ({ status }) => status === 'saved',
          ).length;
          recordCampaignFiles(project.id, campaign.id, results);
        },
        async savePart(blob, name, number) {
          // Browsers want a click for every download after the first. Stopping
          // is a click too, so what is finished is saved straight away.
          if (number > 1 && !signal.aborted)
            await new Promise<void>((resolve) => {
              const go = () => {
                setPart(null);
                resolve();
              };
              signal.addEventListener('abort', go, { once: true });
              setPart(() => go);
            });
          const file = await fileAdapter.downloadBlob(blob, name);
          if (file?.cancelled)
            throw new DOMException('Cancelled', 'AbortError');
          return file;
        },
      });
      setNote(
        [
          t('campaign.exported', { count: saved }),
          result.failed.length
            ? t('campaign.exportFailed', { count: result.failed.length })
            : '',
          result.stopped ? t('campaign.stopped') : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError')
        setNote(t('campaign.nothingSaved'));
      else {
        console.error('[Calqo] campaign export failed', error);
        setNote(t('campaign.exportError'));
      }
    } finally {
      abort.current = null;
      setPart(null);
      setRun(null);
      onBusy(false);
    }
  };

  return (
    <>
      <fieldset
        disabled={!!run}
        className="grid gap-3 text-[12.5px] md:grid-cols-[1fr_130px_110px]"
      >
        <label>
          {t('campaign.pattern')}
          <input
            className={fieldClass}
            spellCheck={false}
            maxLength={200}
            value={output.pattern}
            onChange={(event) => set({ pattern: event.target.value })}
          />
        </label>
        <label>
          {t('campaign.type')}
          <select
            className={fieldClass}
            value={output.type}
            onChange={(event) =>
              set({ type: event.target.value as Output['type'] })
            }
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
            <option value="webp">WebP</option>
            {(moving || output.type === 'mp4') && (
              <option value="mp4">MP4</option>
            )}
          </select>
        </label>
        <label>
          {t('campaign.scale')}
          <select
            className={fieldClass}
            value={output.scale}
            disabled={output.type === 'mp4'}
            onChange={(event) => set({ scale: Number(event.target.value) })}
          >
            {[1, 2, 3].map((scale) => (
              <option key={scale} value={scale}>
                {scale}×
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-1.5 md:col-span-3">
          {TOKENS.map((token) => (
            <button
              key={token}
              type="button"
              className="rounded-full border border-[var(--calqo-divider)] px-2 py-0.5 text-[11px] hover:bg-[var(--calqo-hover)]"
              onClick={() => set({ pattern: `${output.pattern}{${token}}` })}
            >
              {t(`campaign.token.${token}`)}
            </button>
          ))}
          <span className="mx-2 h-4 w-px bg-[var(--calqo-divider)]" />
          {project.contentLocales.map((locale) => (
            <label key={locale} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={output.locales.includes(locale)}
                disabled={
                  output.locales.length === 1 && output.locales[0] === locale
                }
                onChange={(event) =>
                  set({
                    locales: project.contentLocales.filter((code) =>
                      code === locale
                        ? event.target.checked
                        : output.locales.includes(code),
                    ),
                  })
                }
              />
              {locale.toUpperCase()}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="my-3 text-[12.5px]" role="status">
        {t('campaign.fileCount', { count: files.length })}{' '}
        {tracked &&
          t('campaign.fileStates', {
            saved: by('saved').length,
            pending: by('pending').length,
            stale: by('stale').length,
            failed: by('failed').length,
          })}{' '}
        {renamed > 0 && t('campaign.renamed', { count: renamed })}
      </p>
      <div className="calqo-scroll min-h-0 flex-1 overflow-y-auto rounded-[12px] border border-[var(--calqo-divider)]">
        <table className="w-full text-left text-[12px]">
          <thead className="sr-only">
            <tr>
              <th>{t('campaign.file')}</th>
              <th>{t('campaign.state')}</th>
            </tr>
          </thead>
          <tbody>
            {(
              tracked ??
              files.map((file) => ({ file, state: 'pending' as FileState }))
            ).map(({ file, state }) => (
              <tr
                key={file.key}
                className="border-b border-[var(--calqo-divider)] last:border-0"
              >
                <td className="break-all px-3 py-1.5">{file.name}</td>
                <td
                  className={`whitespace-nowrap px-3 py-1.5 text-right ${
                    state === 'failed'
                      ? 'text-[var(--calqo-danger)]'
                      : 'text-[var(--calqo-text-3)]'
                  }`}
                >
                  {t(`campaign.fileState.${state}`)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="mt-4 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 text-[12px] text-[var(--calqo-text-2)]">
          {run ? (
            <label className="flex items-center gap-2">
              <progress value={run.done} max={run.total} />
              {t('campaign.progress', run)}
            </label>
          ) : (
            <p role="status">{note}</p>
          )}
        </div>
        {run ? (
          <>
            {part && (
              <GlassButton variant="primary" onClick={() => part()}>
                {t('campaign.savePart')}
              </GlassButton>
            )}
            <GlassButton onClick={() => abort.current?.abort()}>
              {t('campaign.stop')}
            </GlassButton>
          </>
        ) : (
          <>
            <GlassButton onClick={onBack}>{t('campaign.back')}</GlassButton>
            {by('failed').length > 0 && (
              <GlassButton onClick={() => void start(by('failed'))}>
                {t('campaign.retry', { count: by('failed').length })}
              </GlassButton>
            )}
            {open.length < files.length && (
              <GlassButton
                disabled={!tracked}
                onClick={() => void start(tracked!)}
              >
                {t('campaign.exportAll')}
              </GlassButton>
            )}
            <GlassButton
              variant="primary"
              disabled={!open.length}
              onClick={() => void start(open)}
            >
              {t('campaign.exportOpen', { count: open.length })}
            </GlassButton>
          </>
        )}
      </footer>
    </>
  );
}
