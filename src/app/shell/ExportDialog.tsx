import { PageExport } from '@/app/shell/PageExport';
import { carouselView } from '@/editor/carousel';
import { rasterBudgetError } from '@/lib/schema/budgets';
import { ExportChecks } from '@/app/shell/exports/ExportChecks';
import { ExportField as Field } from '@/app/shell/exports/ExportField';
import { MotionExport } from '@/app/shell/exports/MotionExport';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Download } from 'lucide-react';
import {
  GlassSlider,
  GlassButton,
  GlassSegmentedControl,
  ModalHeader,
  ModalOverlay,
} from '@/components/glass';
import { clipboard, desktop, files } from '@/lib/adapters';
import {
  exportArtboardRaster,
  rasterFilename,
  type RasterFormat,
} from '@/editor/export/rasterExport';
import { exportArtboardSvg } from '@/editor/export/svgExport';
import { htmlSnippet, htmlStandalone } from '@/editor/export/htmlExport';
import {
  analyzeHtmlFidelity,
  exportArtboardHtmlLayout,
} from '@/editor/export/htmlLayoutExport';
import {
  warningIdentity,
  type HtmlExportWarning,
} from '@/editor/export/exportWarnings';
import { exportArchive } from '@/editor/export/exportArchive';
import { uniqueArtboardStems } from '@/editor/export/exportReadiness';
import { isArtboardAnimatable } from '@/editor/export/animationExportReadiness';
import { buildAnimationPackage } from '@/editor/export/animationPackage';
import { resolveSequence } from '@/editor/animation/sceneSequence';
import { isAbort, setExportFraction } from '@/lib/state/progressStore';
import { localeLabel } from '@/editor/i18n-content/contentLocaleService';
import { asTranslate } from '@/lib/i18n/translate';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import type { CalqoArtboard, LocaleCode } from '@/lib/schema';
import { cn } from '@/lib/utils/cn';
import {
  animationPreflight,
  preflightForFormat,
} from '@/editor/export/animationPreflight';

type Format = RasterFormat | 'svg' | 'html';
type Scope = 'active' | 'all';
type HtmlKind = 'wrapper' | 'editable';
type HtmlMode = 'standalone' | 'snippet';
type Scale = '1' | '2' | '3';

function isRaster(format: Format): format is RasterFormat {
  return format === 'png' || format === 'jpeg' || format === 'webp';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });
}

export function ExportDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const workspaceMode = useWorkspaceStore((s) =>
    project ? (s.modeByProject[project.id] ?? 'design') : 'design',
  );
  const animationMode = workspaceMode === 'animate';
  const [format, setFormat] = useState<Format>('png');
  /** PDF and carousel pages choose their own artboards and save themselves. */
  const [pagesChosen, setPagesChosen] = useState(false);
  const pages = pagesChosen && !animationMode;
  const [scale, setScale] = useState<Scale>('2');
  const pixelRatio = Number(scale) as 1 | 2 | 3;
  const [transparent, setTransparent] = useState(false);
  const [quality, setQuality] = useState(0.92);
  const [scope, setScope] = useState<Scope>('active');
  const [localeScope, setLocaleScope] = useState<Scope>('active');
  const [htmlKind, setHtmlKind] = useState<HtmlKind>('wrapper');
  const [htmlMode, setHtmlMode] = useState<HtmlMode>('standalone');
  // Editable HTML for an animated artboard can emit a single file or a neutral
  // agent-handoff package (index.html + assets + manifest + README) as a ZIP.
  const [htmlAnimOutput, setHtmlAnimOutput] = useState<'file' | 'package'>(
    'file',
  );
  // Whether the author accepted that HTML loses some of the motion.
  const [acceptedFallback, setAcceptedFallback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // Live render counter so a long multi-artboard/multi-locale export shows
  // progress rather than an indefinite spinner.
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  // Fidelity notes returned by the last editable-HTML export.
  const [runtimeFidelityNotes, setRuntimeFidelityNotes] = useState<
    HtmlExportWarning[]
  >([]);
  // Editable HTML keeps the motion of an animated artboard or clip.
  const clipSequence = useMemo(
    () => (project ? resolveSequence(project) : null),
    [project],
  );
  const hasClip = (clipSequence?.scenes.length ?? 0) >= 2;
  const animatable = (!!artboard && isArtboardAnimatable(artboard)) || hasClip;
  /** Cancels a still or package export, which keeps going if the dialog closes. */
  const stillAbortRef = useRef<AbortController | null>(null);
  /** Where the last export was saved, to show it in Finder. */
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const saveFile = async (blob: Blob, name: string) => {
    const saved = await files.downloadBlob(blob, name);
    if (saved?.cancelled) throw new DOMException('Cancelled', 'AbortError');
    setSavedPath(saved?.path ?? null);
  };
  /** A finished part of a large batch, waiting for a click: browsers block
   * downloads that follow each other without one. */
  const [waitingPart, setWaitingPart] = useState<{
    part: number;
    save: () => void;
  } | null>(null);
  /** Save one file as it is, or several as an archive that is never held in
   * memory whole. */
  const saveOutputs = async (
    jobs: (() => Promise<{ name: string; blob: Blob }>)[],
    name: string,
    signal: AbortSignal,
    onProgress?: (done: number) => void,
    expectedBytes?: number,
  ) => {
    if (jobs.length === 1) {
      const output = await jobs[0]();
      signal.throwIfAborted();
      onProgress?.(1);
      await saveFile(output.blob, output.name);
      return;
    }
    const { path } = await exportArchive({
      files: jobs,
      name,
      expectedBytes,
      signal,
      onProgress,
      async savePart(blob, partName, part) {
        if (part > 1)
          await new Promise<void>((resolve, reject) => {
            const cancel = () => {
              setWaitingPart(null);
              reject(new DOMException('Cancelled', 'AbortError'));
            };
            signal.addEventListener('abort', cancel, { once: true });
            setWaitingPart({
              part,
              save: () => {
                signal.removeEventListener('abort', cancel);
                setWaitingPart(null);
                resolve();
              },
            });
          });
        await saveFile(blob, partName);
      },
    });
    setSavedPath(path);
  };
  useEffect(() => {
    // The export queue reports its own progress.
    if (!progress?.total) return undefined;
    setExportFraction(progress.done / progress.total);
    return () => setExportFraction(null);
  }, [progress]);

  // The dialog stays mounted once used, so skip its checks while it is closed.
  // Wait for the closing animation, or the text would change on the way out.
  const [checking, setChecking] = useState(open);
  if (open && !checking) setChecking(true);
  useEffect(() => {
    if (open) return undefined;
    const timer = window.setTimeout(() => setChecking(false), 300);
    return () => window.clearTimeout(timer);
  }, [open]);
  const targets = useMemo<CalqoArtboard[]>(() => {
    if (!project || !artboard || !checking) return [];
    return scope === 'all' ? project.artboards : [artboard];
  }, [project, artboard, scope, checking]);

  const localeTargets = useMemo<LocaleCode[]>(() => {
    if (!project) return [];
    return localeScope === 'all'
      ? project.contentLocales
      : [project.activeContentLocale];
  }, [project, localeScope]);

  const fidelityNotes = useMemo(() => {
    if (format !== 'html' || htmlKind !== 'editable') return [];
    const combined = [...analyzeHtmlFidelity(targets), ...runtimeFidelityNotes];
    return [
      ...new Map(
        combined.map((warning) => [warningIdentity(warning), warning]),
      ).values(),
    ];
  }, [format, htmlKind, targets, runtimeFidelityNotes]);

  if (!project || !artboard) return null;

  // Motion that HTML would lose (roadmap 1.2, Phase 1 §3).
  const preflightIssues =
    format === 'html' && htmlKind === 'editable' && animatable
      ? preflightForFormat(
          animationPreflight(artboard, project.clipSettings?.fps ?? 30),
          'html',
        )
      : [];
  const blockingPreflight = preflightIssues.filter((issue) => issue.blocking);
  const needsFallbackConsent =
    blockingPreflight.length > 0 && !acceptedFallback;

  const transparentSupported = format === 'png' || format === 'webp';
  const qualitySupported = format === 'jpeg' || format === 'webp';
  const unsafeSize =
    (isRaster(format) || format === 'html') &&
    targets.some((target) =>
      rasterBudgetError(target.width, target.height, pixelRatio),
    );
  // A batch spanning multiple artboards and/or content locales is bundled into a
  // single .zip so the browser never suppresses the follow-up downloads.
  const totalOutputs = targets.length * localeTargets.length;
  const bundling = totalOutputs > 1;
  const filename = bundling
    ? `${slug(project.name)}.zip`
    : format === 'html'
      ? `${slug(project.name)}-${slug(artboard.name)}.html`
      : format === 'svg'
        ? `${slug(project.name)}-${slug(artboard.name)}.svg`
        : rasterFilename(project.name, artboard.name, format, pixelRatio);

  const renderRaster = (
    target: CalqoArtboard,
    fmt: RasterFormat,
    locale: LocaleCode,
  ) =>
    exportArtboardRaster({
      artboard: carouselView(project, target),
      locale,
      format: fmt,
      pixelRatio,
      transparent: transparent && (fmt === 'png' || fmt === 'webp'),
      quality,
    });

  /**
   * Render one artboard at one content locale to a named file blob. When the
   * batch spans more than one locale, files are nested in a per-locale folder so
   * the same artboard's variants never collide inside the archive.
   */
  const renderTarget = async (
    target: CalqoArtboard,
    stem: string,
    locale: LocaleCode,
    notes: HtmlExportWarning[],
  ): Promise<{ name: string; blob: Blob }> => {
    const projectSlug = slug(project.name);
    const dir = localeTargets.length > 1 ? `${locale}/` : '';
    const scaleSuffix = pixelRatio > 1 ? `@${pixelRatio}x` : '';
    if (isRaster(format)) {
      const ext = format === 'jpeg' ? 'jpg' : format;
      const blob = await renderRaster(target, format, locale);
      return {
        name: `${dir}${projectSlug}-${stem}${scaleSuffix}.${ext}`,
        blob,
      };
    }
    if (format === 'svg') {
      const { svg } = await exportArtboardSvg(
        carouselView(project, target),
        locale,
      );
      return {
        name: `${dir}${projectSlug}-${stem}.svg`,
        blob: new Blob([svg], { type: 'image/svg+xml' }),
      };
    }
    if (htmlKind === 'editable') {
      // Editable HTML: real text/CSS nodes from the document, with per-layer
      // raster fallbacks and grouped fidelity notes.
      const result = await exportArtboardHtmlLayout(
        carouselView(project, target),
        locale,
        {
          title: `${project.name} — ${target.name}`,
          project,
          mode: htmlMode,
        },
      );
      notes.push(...result.warnings);
      return {
        name: `${dir}${projectSlug}-${stem}.html`,
        blob: new Blob([result.html], { type: 'text/html' }),
      };
    }
    // HTML (image wrapper) — always a PNG of the artboard.
    const blob = await renderRaster(target, 'png', locale);
    const pngDataUrl = await blobToDataUrl(blob);
    const html = (htmlMode === 'snippet' ? htmlSnippet : htmlStandalone)({
      title: `${project.name} — ${target.name}`,
      width: target.width,
      height: target.height,
      pngDataUrl,
    });
    return {
      name: `${dir}${projectSlug}-${stem}.html`,
      blob: new Blob([html], { type: 'text/html' }),
    };
  };

  /**
   * Neutral animation-package export (plan §11 / AN-3.4): the active animated
   * artboard as a ZIP of index.html + assets + manifest.json + README.md, one
   * package per content locale, bundled together when more than one is selected.
   */
  const handlePackageExport = async () => {
    const { signal } = (stillAbortRef.current = new AbortController());
    setBusy(true);
    setStatus(null);
    const notes: HtmlExportWarning[] = [];
    setRuntimeFidelityNotes([]);
    const projectSlug = slug(project.name);
    const artboardSlug = slug(artboard.name);
    try {
      const render = async (locale: LocaleCode) => {
        const dir = localeTargets.length > 1 ? `${locale}-` : '';
        const pkg = await buildAnimationPackage(
          project,
          carouselView(project, artboard),
          locale,
        );
        notes.push(...pkg.warnings);
        return {
          name: `${dir}${projectSlug}-${artboardSlug}-animation.zip`,
          blob: new Blob([pkg.zip], { type: 'application/zip' }),
        };
      };
      await saveOutputs(
        localeTargets.map((locale) => () => render(locale)),
        `${projectSlug}-animation.zip`,
        signal,
      );
      setRuntimeFidelityNotes(notes);
      setStatus(t('export.done'));
    } catch (error) {
      if (isAbort(error)) setStatus(t('export.videoCancelled'));
      else {
        console.error('[Calqo] animation package export failed', error);
        setStatus(t('export.failed'));
      }
    } finally {
      stillAbortRef.current = null;
      setBusy(false);
    }
  };

  const handleExport = async () => {
    setSavedPath(null);
    if (
      format === 'html' &&
      htmlKind === 'editable' &&
      htmlAnimOutput === 'package' &&
      animatable
    ) {
      await handlePackageExport();
      return;
    }
    const { signal } = (stillAbortRef.current = new AbortController());
    setBusy(true);
    setStatus(null);
    // Collision-free stems so a batch with duplicate artboard names never
    // overwrites earlier files (plan Phase K).
    const stems = uniqueArtboardStems(targets, slug);
    const total = totalOutputs;
    setProgress({ done: 0, total });
    // Fidelity notes accumulate across the whole batch (deduplicated), so a
    // multi-artboard export never shows only the last artboard's notes.
    const notes: HtmlExportWarning[] = [];
    setRuntimeFidelityNotes([]);
    try {
      await saveOutputs(
        localeTargets.flatMap((locale) =>
          targets.map(
            (target, i) => () => renderTarget(target, stems[i], locale, notes),
          ),
        ),
        `${slug(project.name)}.zip`,
        signal,
        (done) => setProgress({ done, total }),
        // Compressed artwork is seldom above one byte per pixel.
        localeTargets.length *
          targets.reduce((sum, { width, height }) => sum + width * height, 0) *
          (format === 'svg' ? 1 : pixelRatio ** 2),
      );
      setRuntimeFidelityNotes(notes);
      setStatus(t('export.done'));
    } catch (error) {
      if (isAbort(error)) setStatus(t('export.videoCancelled'));
      else {
        console.error('[Calqo] export failed', error);
        setStatus(t('export.failed'));
      }
    } finally {
      stillAbortRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  const handleCopyImage = async () => {
    if (!isRaster(format)) return;
    setBusy(true);
    setStatus(null);
    try {
      const blob = await renderRaster(
        artboard,
        'png',
        project.activeContentLocale,
      );
      const ok = await clipboard.writeImage(blob);
      setStatus(ok ? t('export.copied') : t('export.copyUnsupported'));
    } catch {
      setStatus(t('export.copyUnsupported'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyHtml = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const blob = await renderRaster(
        artboard,
        'png',
        project.activeContentLocale,
      );
      const pngDataUrl = await blobToDataUrl(blob);
      const html = htmlSnippet({
        title: `${project.name} — ${artboard.name}`,
        width: artboard.width,
        height: artboard.height,
        pngDataUrl,
      });
      const ok = await clipboard.writeText(html);
      setStatus(ok ? t('export.copied') : t('export.copyUnsupported'));
    } catch {
      setStatus(t('export.copyUnsupported'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay
      open={open}
      onClose={onClose}
      labelledBy="export-title"
      className="max-h-[88vh] overflow-y-auto calqo-scroll w-[min(540px,100%)] p-5"
    >
      <ModalHeader
        id="export-title"
        title={t('export.title')}
        subtitle={t(
          animationMode ? 'export.animationSubtitle' : 'export.subtitle',
        )}
        onClose={onClose}
      />

      <div className="space-y-4">
        {animationMode ? (
          checking && (
            <MotionExport
              key={project.id}
              project={project}
              artboard={artboard}
              onClose={onClose}
            />
          )
        ) : (
          <Field label={t('export.format')}>
            <GlassSegmentedControl<Format | 'pdf'>
              ariaLabel={t('export.format')}
              className="flex w-full flex-wrap [&>button]:flex-1"
              value={pages ? 'pdf' : format}
              onChange={(value) => {
                setPagesChosen(value === 'pdf');
                if (value !== 'pdf') setFormat(value);
              }}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPG' },
                { value: 'webp', label: 'WebP' },
                { value: 'svg', label: 'SVG' },
                { value: 'pdf', label: 'PDF' },
                { value: 'html', label: 'HTML' },
              ]}
            />
          </Field>
        )}

        {animationMode ? null : pages ? (
          <PageExport
            key={artboard.id}
            project={project}
            artboard={artboard}
            plain
          />
        ) : (
          <>
            {(isRaster(format) || format === 'html') && (
              <Field label={t('export.scale')}>
                <GlassSegmentedControl<Scale>
                  ariaLabel={t('export.scale')}
                  value={scale}
                  onChange={setScale}
                  options={[
                    { value: '1', label: '1x' },
                    { value: '2', label: '2x' },
                    { value: '3', label: '3x' },
                  ]}
                />
              </Field>
            )}

            {transparentSupported && (
              <Field label={t('export.background')}>
                <GlassSegmentedControl<'normal' | 'transparent'>
                  ariaLabel={t('export.background')}
                  value={transparent ? 'transparent' : 'normal'}
                  onChange={(value) => setTransparent(value === 'transparent')}
                  options={[
                    { value: 'normal', label: t('export.bgNormal') },
                    { value: 'transparent', label: t('export.bgTransparent') },
                  ]}
                />
              </Field>
            )}

            {qualitySupported && (
              <Field label={t('export.quality')}>
                <div className="flex items-center gap-3">
                  <GlassSlider
                    min={10}
                    max={100}
                    value={Math.round(quality * 100)}
                    onChange={(e) => setQuality(Number(e.target.value) / 100)}
                    className="flex-1"
                  />
                  <span className="w-9 text-right text-[12px] tabular-nums text-[var(--calqo-text-2)]">
                    {Math.round(quality * 100)}
                  </span>
                </div>
              </Field>
            )}

            {format === 'html' && (
              <Field label={t('export.htmlKind')}>
                <GlassSegmentedControl<HtmlKind>
                  ariaLabel={t('export.htmlKind')}
                  value={htmlKind}
                  onChange={setHtmlKind}
                  options={[
                    { value: 'wrapper', label: t('export.htmlWrapper') },
                    { value: 'editable', label: t('export.htmlEditable') },
                  ]}
                />
              </Field>
            )}

            {format === 'html' && htmlKind === 'editable' && (
              <p className="px-1 text-[11px] text-[var(--calqo-text-3)]">
                {t('export.htmlEditableHint')}
              </p>
            )}

            {format === 'html' && htmlKind === 'editable' && animatable && (
              <Field label={t('export.htmlAnimOutput')}>
                <GlassSegmentedControl<'file' | 'package'>
                  ariaLabel={t('export.htmlAnimOutput')}
                  value={htmlAnimOutput}
                  onChange={setHtmlAnimOutput}
                  options={[
                    { value: 'file', label: t('export.htmlAnimFile') },
                    { value: 'package', label: t('export.htmlAnimPackage') },
                  ]}
                />
              </Field>
            )}

            {format === 'html' && htmlKind === 'wrapper' && (
              <Field label={t('export.htmlMode')}>
                <GlassSegmentedControl<HtmlMode>
                  ariaLabel={t('export.htmlMode')}
                  value={htmlMode}
                  onChange={setHtmlMode}
                  options={[
                    { value: 'standalone', label: t('export.standalone') },
                    { value: 'snippet', label: t('export.snippet') },
                  ]}
                />
              </Field>
            )}

            <Field label={t('export.scope')}>
              <GlassSegmentedControl<Scope>
                ariaLabel={t('export.scope')}
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'active', label: t('export.activeArtboard') },
                  {
                    value: 'all',
                    label: t('export.allArtboards', {
                      count: project.artboards.length,
                    }),
                  },
                ]}
              />
            </Field>

            {project.contentLocales.length > 1 && (
              <Field label={t('export.localeScope')}>
                <GlassSegmentedControl<Scope>
                  ariaLabel={t('export.localeScope')}
                  value={localeScope}
                  onChange={setLocaleScope}
                  options={[
                    {
                      value: 'active',
                      label: t('export.activeLocale', {
                        locale: localeLabel(
                          project.activeContentLocale,
                          i18n.language,
                        ),
                      }),
                    },
                    {
                      value: 'all',
                      label: t('export.allLocales', {
                        count: project.contentLocales.length,
                      }),
                    },
                  ]}
                />
              </Field>
            )}

            <Field label={t('export.filename')}>
              <p className="truncate text-[12px] text-[var(--calqo-text-2)]">
                {filename}
              </p>
              {isRaster(format) && (
                <p className="text-[11.5px] tabular-nums text-[var(--calqo-text-3)]">
                  {targets
                    .map(
                      (target) =>
                        `${target.name}: ${Math.ceil(target.width * pixelRatio)} × ${Math.ceil(target.height * pixelRatio)} px`,
                    )
                    .join(' · ')}
                </p>
              )}
            </Field>

            {unsafeSize && (
              <p role="alert" className="text-[12px] text-[var(--calqo-text)]">
                {t('export.unsafeSize')}
              </p>
            )}
            {checking && (
              <ExportChecks
                project={project}
                targets={targets}
                locales={localeTargets}
                exportingAll={scope === 'all'}
                svg={format === 'svg'}
                onClose={onClose}
              />
            )}

            {fidelityNotes.length > 0 &&
              format === 'html' &&
              htmlKind === 'editable' && (
                <div className="rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] px-3 py-2">
                  <p className="mb-1 text-[11px] font-semibold text-[var(--calqo-text-2)]">
                    {t('export.fidelityNotes')}
                  </p>
                  <ul className="max-h-28 space-y-0.5 overflow-y-auto calqo-scroll">
                    {fidelityNotes.map((note) => (
                      <li
                        key={warningIdentity(note)}
                        className="text-[11px] text-[var(--calqo-text-3)]"
                      >
                        {formatHtmlWarning(note, asTranslate(t))}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

            {preflightIssues.length > 0 && (
              <div
                role="region"
                aria-label={t('export.preflight.title')}
                className={cn(
                  'rounded-[var(--calqo-radius-sm)] border px-3 py-2',
                  blockingPreflight.length > 0
                    ? 'border-[#E8B339]/40 bg-[#E8B339]/10'
                    : 'border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)]',
                )}
              >
                <p className="mb-1 text-[11px] font-semibold text-[var(--calqo-text-2)]">
                  {t('export.preflight.title')}
                </p>
                <ul className="max-h-28 space-y-0.5 overflow-y-auto calqo-scroll">
                  {preflightIssues.map((issue) => (
                    <li
                      key={`${issue.code}:${issue.layerName ?? ''}`}
                      className={cn(
                        'text-[11px]',
                        issue.blocking
                          ? 'text-[var(--calqo-text)]'
                          : 'text-[var(--calqo-text-3)]',
                      )}
                    >
                      {asTranslate(t)(`export.preflight.codes.${issue.code}`, {
                        name: issue.layerName ?? '',
                        ...(issue.params ?? {}),
                      })}
                    </li>
                  ))}
                </ul>
                {blockingPreflight.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        // Video lives in Animate mode.
                        useWorkspaceStore
                          .getState()
                          .setMode(project.id, 'animate')
                      }
                      className="text-[11px] font-medium text-[var(--calqo-accent)] hover:underline"
                    >
                      {t('export.preflight.switchTo', { format: 'MP4' })}
                    </button>
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--calqo-text-2)]">
                      <input
                        type="checkbox"
                        checked={acceptedFallback}
                        onChange={(event) =>
                          setAcceptedFallback(event.target.checked)
                        }
                        className="accent-[var(--calqo-accent)]"
                      />
                      {t('export.preflight.accept.html')}
                    </label>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {!pages && !animationMode && (
        <footer className="mt-5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[12px] text-[var(--calqo-text-3)]">
            {status && (
              <Check size={13} className="text-[var(--calqo-accent)]" />
            )}
            {status}
            {savedPath && (
              <button
                type="button"
                className="text-[var(--calqo-accent)]"
                onClick={() => void desktop.reveal(savedPath)}
              >
                {t('export.reveal')}
              </button>
            )}
          </span>
          <div className="flex items-center gap-2">
            {isRaster(format) && (
              <GlassButton
                onClick={handleCopyImage}
                disabled={busy || unsafeSize}
              >
                <Copy size={14} />
                {t('export.copyImage')}
              </GlassButton>
            )}
            {format === 'html' && htmlKind === 'wrapper' && (
              <GlassButton
                onClick={handleCopyHtml}
                disabled={busy || unsafeSize}
              >
                <Copy size={14} />
                {t('export.copySnippet')}
              </GlassButton>
            )}
            {busy && stillAbortRef.current && (
              <GlassButton onClick={() => stillAbortRef.current?.abort()}>
                {t('export.videoCancel')}
              </GlassButton>
            )}
            {waitingPart ? (
              <GlassButton variant="primary" onClick={waitingPart.save}>
                <Download size={14} />
                {t('export.savePart', { part: waitingPart.part })}
              </GlassButton>
            ) : (
              <GlassButton
                variant="primary"
                onClick={handleExport}
                disabled={busy || unsafeSize || needsFallbackConsent}
                loading={busy}
              >
                {!busy && <Download size={14} />}
                {busy
                  ? progress && progress.total > 1
                    ? t('export.workingCount', progress)
                    : t('export.working')
                  : t('export.download')}
              </GlassButton>
            )}
          </div>
        </footer>
      )}
    </ModalOverlay>
  );
}

function slug(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'calqo'
  );
}

function formatHtmlWarning(
  warning: HtmlExportWarning,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const reason = warning.reason
    ? t(`export.htmlWarnings.reasons.${warning.reason}`)
    : undefined;
  return t(`export.htmlWarnings.codes.${warning.code}`, {
    name: warning.layerName ?? '',
    reason,
  });
}
