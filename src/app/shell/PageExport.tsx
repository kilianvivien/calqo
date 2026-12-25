import { Files } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, GlassDisclosure } from '@/components/glass';
import { carouselPages } from '@/editor/carousel';
import { ExportBudgetError } from '@/editor/export/exportBudget';
import { exportPages } from '@/editor/export/pageExport';
import { canShareFiles } from '@/editor/export/share';
import { isAbort } from '@/lib/state/progressStore';
import { files } from '@/lib/adapters';
import type { PageProps } from './CarouselControls';

export function PageExport({
  project,
  artboard,
  mobile,
  plain,
}: PageProps & {
  mobile?: boolean;
  /** Without its own disclosure, for a dialog that already chose it. */
  plain?: boolean;
}) {
  const { t } = useTranslation('editor');
  const group = carouselPages(project, artboard);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [prepared, setPrepared] = useState<File | null>(null);
  const ids =
    selection ?? (group.length ? group : project.artboards).map((b) => b.id);
  const targets = project.artboards.filter((b) => ids.includes(b.id));
  const controller = useRef<AbortController | null>(null);
  const run = async (format: 'pdf' | 'slices') => {
    setBusy(true);
    setStatus('');
    setPrepared(null);
    const { signal } = (controller.current = new AbortController());
    try {
      const { name, blob } = await exportPages(
        project,
        targets,
        all ? project.contentLocales : [project.activeContentLocale],
        format,
        signal,
      );
      signal.throwIfAborted();
      if (mobile && canShareFiles()) {
        const file = new File([blob], name, { type: blob.type });
        if (navigator.canShare({ files: [file] })) {
          setPrepared(file);
          return;
        }
      }
      await files.downloadBlob(blob, name);
      setStatus('mobile.export.downloaded');
    } catch (error) {
      setStatus(
        isAbort(error)
          ? 'export.videoCancelled'
          : error instanceof ExportBudgetError
            ? 'carousel.budget'
            : 'mobile.export.failed',
      );
    } finally {
      setBusy(false);
    }
  };
  const share = async (file: File) => {
    try {
      await navigator.share({ files: [file], title: project.name });
      setStatus('mobile.export.shared');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        setStatus('mobile.export.failed');
    }
  };
  const content = (
    <>
      <fieldset
        disabled={busy}
        className="mt-2 grid min-w-0 gap-2"
        onChange={() => {
          setStatus('');
          setPrepared(null);
        }}
      >
        <div className="flex flex-wrap gap-2">
          <GlassButton
            onClick={() => {
              setSelection(project.artboards.map((b) => b.id));
              setPrepared(null);
            }}
          >
            {t('carousel.all')}
          </GlassButton>
          {group.length > 0 && (
            <GlassButton
              onClick={() => {
                setSelection(null);
                setPrepared(null);
              }}
            >
              {t('carousel.title')}
            </GlassButton>
          )}
        </div>
        <div className="tool-options calqo-scroll max-h-48 overflow-y-auto">
          {project.artboards.map((b, i) => (
            <label className="flex min-h-9 items-center gap-2" key={b.id}>
              <input
                type="checkbox"
                checked={ids.includes(b.id)}
                onChange={(e) =>
                  setSelection(
                    e.target.checked
                      ? [...ids, b.id]
                      : ids.filter((id) => id !== b.id),
                  )
                }
              />
              <span className="truncate">
                {i + 1}. {b.name}
              </span>
            </label>
          ))}
        </div>
        {project.contentLocales.length > 1 && (
          <label className="flex min-h-9 items-center gap-2">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />
            {t('carousel.locales')} ({project.contentLocales.join(', ')})
          </label>
        )}
        <p className="text-[var(--calqo-text-2)]">{t('carousel.fidelity')}</p>
        <div className="flex flex-wrap gap-2">
          <GlassButton
            variant="primary"
            className="h-auto min-h-10 flex-1 whitespace-normal"
            disabled={!targets.length}
            onClick={() => run('pdf')}
          >
            {t('carousel.pdf')} ({targets.length})
          </GlassButton>
          <GlassButton
            className="h-auto min-h-10 flex-1 whitespace-normal"
            disabled={!targets.length}
            onClick={() => run('slices')}
          >
            {t('carousel.slices')} ({targets.length})
          </GlassButton>
        </div>
        {prepared && (
          <>
            <p>{prepared.name}</p>
            <GlassButton onClick={() => share(prepared)}>
              {t('mobile.export.share')}
            </GlassButton>
            <GlassButton
              onClick={() => files.downloadBlob(prepared, prepared.name)}
            >
              {t('carousel.download')}
            </GlassButton>
          </>
        )}
        <span role="status">
          {busy ? t('carousel.busy') : status ? t(status) : ''}
        </span>
      </fieldset>
      {busy && (
        <GlassButton
          className="mt-2"
          onClick={() => controller.current?.abort()}
        >
          {t('export.videoCancel')}
        </GlassButton>
      )}
    </>
  );
  if (plain) return <div className="tool-controls">{content}</div>;
  return (
    <GlassDisclosure
      icon={Files}
      className="mb-3"
      title={t('carousel.outputs')}
    >
      {content}
    </GlassDisclosure>
  );
}
