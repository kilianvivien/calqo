import { SKETCH_READY } from '@/editor/sketch/version';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Download, X } from 'lucide-react';
import {
  GlassButton,
  GlassIconButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import { localeLabel } from '@/editor/i18n-content/contentLocaleService';
import { files } from '@/lib/adapters';
import { carouselView } from '@/editor/carousel';
import { exportArchive } from '@/editor/export/exportArchive';
import { slugifyFileName } from '@/editor/export/calqoFile';
import { DesignReadError } from '@/editor/interchange/model';
import { ExportBudgetError } from '@/editor/export/exportBudget';
import type {
  EditableExport,
  EditableOptions,
} from '@/editor/interchange/exportEditable';
import { isAbort } from '@/lib/state/progressStore';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { ReportCounts, ReportList } from './ReportList';

const ALL = '*';

/** Send artboards to another editor, and say first what will change. */
export function ExportEditableDialog() {
  const open = useUiStore((s) => s.toolDialog?.kind === 'exportEditable');
  return open ? <ExportEditableDialogInner /> : null;
}

function ExportEditableDialogInner() {
  const { t, i18n } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const close = useCallback(() => setToolDialog(null), [setToolDialog]);
  const [format, setFormat] = useState<EditableOptions['format']>('svg');
  const [vectorText, setVectorText] = useState<EditableOptions['text']>('live');
  // Pixels until someone has checked in Photoshop that text stays editable.
  const [layerText, setLayerText] = useState<EditableOptions['text']>('paths');
  const [text, setText] =
    format === 'psd' ? [layerText, setLayerText] : [vectorText, setVectorText];
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [locale, setLocale] = useState(project?.activeContentLocale ?? 'en');
  const [result, setResult] = useState<EditableExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const saving = useRef<AbortController | null>(null);
  useEffect(() => () => saving.current?.abort(), []);

  // Build the files whenever a choice changes, so the report is always about
  // what will be saved. In a layout effect, so Save never shows a new choice
  // while it still holds the file of the previous one.
  useLayoutEffect(() => {
    if (!project || !artboard) return;
    const controller = new AbortController();
    setResult(null);
    setError(null);
    setAccepted(false);
    const boards = scope === 'all' ? project.artboards : [artboard];
    void import('@/editor/interchange/exportEditable')
      .then(({ exportEditable }) =>
        exportEditable(
          project,
          boards.map((board) => carouselView(project, board)),
          {
            format,
            text,
            locales: locale === ALL ? project.contentLocales : [locale],
            signal: controller.signal,
          },
        ),
      )
      .then(
        (made) => !controller.signal.aborted && setResult(made),
        (cause) => {
          if (controller.signal.aborted || isAbort(cause)) return;
          console.error('[Calqo] editable export failed', cause);
          setError(
            cause instanceof ExportBudgetError ||
              cause instanceof DesignReadError
              ? 'interchange.exportTooLarge'
              : 'mobile.export.failed',
          );
        },
      );
    return () => controller.abort();
  }, [project, artboard, format, text, scope, locale]);

  if (!project || !artboard) return null;

  const save = async () => {
    if (!result) return;
    const { signal } = (saving.current = new AbortController());
    try {
      if (result.files.length === 1)
        await files.downloadBlob(result.files[0].blob, result.files[0].name);
      else
        await exportArchive({
          files: result.files.map((file) => async () => file),
          name: `${slugifyFileName(project.name)}.zip`,
          signal,
          savePart: (blob, name) => files.downloadBlob(blob, name),
        });
      if (!signal.aborted) close();
    } catch (cause) {
      if (isAbort(cause)) return;
      console.error('[Calqo] editable export could not be saved', cause);
      setError('mobile.export.failed');
    }
  };
  // Text in Photoshop files is still to be checked there.
  const textChoice =
    format !== 'figma' &&
    format !== 'sketch' &&
    (format !== 'psd' || import.meta.env.DEV);
  const skipped = result?.entries.some((entry) => entry.outcome === 'skipped');

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="export-editable-title"
      className="glass glass-strong flex max-h-[88vh] w-[min(560px,calc(100vw-3rem))] flex-col rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2
            id="export-editable-title"
            className="text-[16px] font-semibold text-[var(--calqo-text)]"
          >
            {t('interchange.exportTitle')}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
            {t('interchange.exportSubtitle')}
          </p>
        </div>
        <GlassIconButton label={t('export.close')} onClick={close}>
          <X size={15} />
        </GlassIconButton>
      </header>

      <div className="calqo-scroll min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        <div className="flex flex-wrap items-center gap-3">
          <GlassSegmentedControl
            ariaLabel={t('interchange.format')}
            value={format}
            onChange={setFormat}
            options={[
              { value: 'svg', label: 'SVG' },
              { value: 'pdf', label: 'PDF' },
              { value: 'psd', label: 'Photoshop' },
              { value: 'figma', label: 'Figma' },
              ...(SKETCH_READY
                ? [{ value: 'sketch' as const, label: 'Sketch' }]
                : []),
            ]}
          />
          {textChoice && (
            <GlassSegmentedControl
              ariaLabel={t('interchange.text')}
              value={text}
              onChange={setText}
              options={[
                { value: 'live', label: t('interchange.liveText') },
                {
                  value: 'paths',
                  label: t(
                    format === 'psd'
                      ? 'interchange.textPixels'
                      : 'interchange.textPaths',
                  ),
                },
              ]}
            />
          )}
          {project.artboards.length > 1 && (
            <GlassSegmentedControl
              ariaLabel={t('interchange.scope')}
              value={scope}
              onChange={setScope}
              options={[
                { value: 'current', label: t('interchange.currentBoard') },
                {
                  value: 'all',
                  label: t('interchange.allBoards', {
                    count: project.artboards.length,
                  }),
                },
              ]}
            />
          )}
          {project.contentLocales.length > 1 && (
            <select
              aria-label={t('interchange.language')}
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
              className="h-8 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] text-[var(--calqo-text)]"
            >
              {project.contentLocales.map((code) => (
                <option key={code} value={code}>
                  {localeLabel(code, i18n.language)}
                </option>
              ))}
              <option value={ALL}>{t('interchange.allLanguages')}</option>
            </select>
          )}
        </div>
        <p className="text-[11.5px] text-[var(--calqo-text-3)]">
          {t(
            format === 'figma'
              ? 'interchange.figma.sendHint'
              : format === 'sketch'
                ? 'interchange.sketchHint'
                : format === 'psd'
                  ? textChoice && text === 'live'
                    ? 'interchange.psdTextHint'
                    : 'interchange.psdHint'
                  : text === 'paths'
                    ? 'interchange.pathsHint'
                    : format === 'pdf'
                      ? 'interchange.pdfTextHint'
                      : 'interchange.svgTextHint',
          )}{' '}
          {t('interchange.exportColors')}
        </p>
        {error ? (
          <p role="alert" className="text-[12px] text-[var(--calqo-text)]">
            {t(error)}
          </p>
        ) : result ? (
          <>
            <ReportCounts entries={result.entries} />
            <ReportList entries={result.entries} />
          </>
        ) : (
          <p
            role="status"
            className="py-8 text-center text-[12.5px] text-[var(--calqo-text-2)]"
          >
            {t('interchange.preparing')}
          </p>
        )}
      </div>

      <footer className="mt-4 flex items-center justify-end gap-2">
        {skipped && (
          <label className="mr-auto flex items-center gap-2 text-[12px] text-[var(--calqo-text-2)]">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
              className="accent-[var(--calqo-accent)]"
            />
            {t('interchange.acknowledge')}
          </label>
        )}
        <GlassButton
          variant="primary"
          disabled={!result || (skipped && !accepted)}
          onClick={() => void save()}
        >
          <Download size={14} />
          {t('interchange.save')}
        </GlassButton>
      </footer>
    </ModalOverlay>
  );
}
