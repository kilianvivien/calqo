import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, Link2, X } from 'lucide-react';
import {
  GlassButton,
  GlassIconButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import { fonts } from '@/lib/adapters';
import { useActiveProject } from '@/lib/state/selectors';
import { DesignReadError, type DesignSource } from '@/editor/interchange/model';
import {
  openDesign,
  prepareDesign,
  readPages,
  type PageFacts,
  type PreparedDesign,
  type Target,
} from '@/editor/interchange/session';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import { useUiStore } from '@/lib/state/uiStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { usePhoneLayout } from '@/lib/hooks/useResponsiveMode';
import { isAbort } from '@/lib/state/progressStore';
import i18n from '@/lib/i18n';
import { DESIGN_ACCEPT } from '@/editor/interchange/accept';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import type { Choice } from '@/editor/figma/reconcile';
import { BeforeAfter } from './BeforeAfter';
import { ChangeList } from './ChangeList';
import { ReportCounts, ReportList } from './ReportList';
import { saveReport } from '@/editor/interchange/report';

/** Formats that go by the name of their app. */
const APPS: Record<string, string> = {
  figma: 'Figma',
  sketch: 'Sketch',
  illustrator: 'Illustrator',
};

type Stage = 'pick' | 'reading' | 'choose' | 'converting' | 'review';

function errorCode(error: unknown): string {
  if (error instanceof DesignReadError) return error.code;
  if ((error as Error)?.name === 'QuotaExceededError') return 'quota';
  return 'failed';
}

/** Pixels for each point of a PDF page. */
const SCALES = [
  { value: '1', scale: 1 },
  { value: '96', scale: 96 / 72 },
  { value: '2', scale: 2 },
  { value: '300', scale: 300 / 72 },
];

const field =
  'h-8 min-w-0 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] ' +
  'bg-[var(--calqo-glass)] px-2 text-[12px] text-[var(--calqo-text)] outline-none ' +
  'focus:border-[var(--calqo-accent)]';

/** Open a design file as a project, or place it on the current artboard. */
export function InterchangeDialog({ onOpened }: { onOpened?: () => void }) {
  const dialog = useUiStore((s) => s.toolDialog);
  if (dialog?.kind !== 'open' && dialog?.kind !== 'place') return null;
  return (
    <InterchangeDialogInner
      place={dialog.kind === 'place'}
      dropped={dialog.file}
      onOpened={onOpened}
    />
  );
}

function InterchangeDialogInner({
  place,
  dropped,
  onOpened,
}: {
  place: boolean;
  dropped?: File;
  onOpened?: () => void;
}) {
  const { t } = useTranslation('editor');
  const phone = usePhoneLayout();
  const project = useActiveProject();
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const close = useCallback(() => setToolDialog(null), [setToolDialog]);
  const inputRef = useRef<HTMLInputElement>(null);

  const [stage, setStage] = useState<Stage>('pick');
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<DesignSource | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [selected, setSelected] = useState<number[]>([]);
  const [appearance, setAppearance] = useState(phone);
  const [update, setUpdate] = useState(false);
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(
    new Map(),
  );
  const [scale, setScale] = useState('1');
  const [facts, setFacts] = useState<PageFacts | null>(null);
  const [fontList, setFontList] = useState<string[]>([]);
  const [replacements, setReplacements] = useState<Map<string, string>>(
    new Map(),
  );
  const [links, setLinks] = useState<Map<string, File>>(new Map());
  const [prepared, setPrepared] = useState<PreparedDesign | null>(null);
  const [view, setView] = useState(0);
  const [images, setImages] = useState<{
    before?: string;
    after: string;
  } | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [agreed, setAgreed] = useState(false);

  /** What has to be stopped or removed when the dialog closes. */
  const held = useRef<{
    task?: AbortController;
    source?: DesignSource;
    prepared?: PreparedDesign;
    urls: string[];
  }>({ urls: [] });
  const begin = () => {
    held.current.task?.abort();
    held.current.task = new AbortController();
    return held.current.task.signal;
  };
  const release = () => {
    const { task, source: open, prepared: staged, urls } = held.current;
    task?.abort();
    open?.close();
    void staged?.discard();
    urls.forEach((url) => URL.revokeObjectURL(url));
    held.current = { urls: [] };
  };
  useEffect(() => release, []);

  const keepUrl = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    held.current.urls.push(url);
    return url;
  };

  const start = async (file: File) => {
    release();
    setSource(null);
    setFacts(null);
    setPrepared(null);
    setThumbs({});
    setLinks(new Map());
    setReplacements(new Map());
    setError(null);
    setStage('reading');
    const signal = begin();
    try {
      const found = await openDesign(file, signal);
      if (signal.aborted) return found.close();
      held.current.source = found;
      setSource(found);
      setSelected([0]);
      setAgreed(false);
      setAppearance(!!found.flat || (phone && !found.figma));
      setUpdate(false);
      setStage('choose');
    } catch (cause) {
      if (signal.aborted || isAbort(cause)) return;
      console.error('[Calqo] design file could not be read', cause);
      setError(errorCode(cause));
      setStage('pick');
    }
  };

  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (dropped) void startRef.current(dropped);
  }, [dropped]);

  useEffect(() => {
    void fonts
      .listFonts()
      .then((list) => setFontList(list.map((f) => f.family)));
  }, []);

  // Page previews, one at a time.
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    void (async () => {
      for (let i = 0; i < Math.min(source.pages.length, 60); i++) {
        try {
          const blob = await source.thumbnail(i, 240, controller.signal);
          if (controller.signal.aborted) return;
          const url = keepUrl(blob);
          setThumbs((current) => ({ ...current, [i]: url }));
        } catch {
          if (controller.signal.aborted) return;
        }
      }
    })();
    return () => controller.abort();
  }, [source]);

  // Read the chosen pages again whenever the choice changes.
  const factor = source?.points
    ? SCALES.find((s) => s.value === scale)!.scale
    : 1;
  useEffect(() => {
    if (!source || !selected.length) {
      setFacts(null);
      return;
    }
    const controller = new AbortController();
    setFacts(null);
    setError(null);
    readPages(
      source,
      selected,
      { appearance, scale: factor },
      controller.signal,
    ).then(
      (found) => !controller.signal.aborted && setFacts(found),
      (cause) => {
        if (controller.signal.aborted) return;
        console.error('[Calqo] design pages could not be read', cause);
        setError(errorCode(cause));
      },
    );
    return () => controller.abort();
  }, [source, selected, appearance, factor]);

  // Artboards of this project that the chosen frames belong to.
  const linked =
    project && source?.linked && !appearance
      ? selected.map((index) => source.linked!(project, index))
      : [];
  const canUpdate = linked.length > 0 && linked.every(Boolean);
  const updating = update && canUpdate;

  const convert = async () => {
    if (!source || !facts) return;
    const artboardId = useSelectionStore.getState().activeArtboardId;
    const target: Target =
      updating && project
        ? { kind: 'update', projectId: project.id }
        : place && project
          ? {
              kind: 'place',
              projectId: project.id,
              artboardId:
                project.artboards.find((board) => board.id === artboardId)
                  ?.id ?? project.artboards[0].id,
            }
          : { kind: 'open' };
    setStage('converting');
    setError(null);
    const signal = begin();
    try {
      const result = await prepareDesign(facts, {
        name: source.name,
        target,
        fonts: replacements,
        links,
        locale: i18n.language.startsWith('fr') ? 'fr' : 'en',
        signal,
      });
      if (signal.aborted) return void result.discard();
      held.current.prepared = result;
      setPrepared(result);
      setChoices(new Map());
      setAccepted(false);
      setView(0);
      setStage('review');
    } catch (cause) {
      if (signal.aborted || isAbort(cause)) return;
      console.error('[Calqo] design file could not be converted', cause);
      setError(errorCode(cause));
      setStage('choose');
    }
  };

  // The comparison for the page in view.
  useEffect(() => {
    if (!prepared || !source) return;
    const controller = new AbortController();
    setImages(null);
    const board = prepared.boards[view];
    void (async () => {
      const edge = 1000;
      const [before, after] = await Promise.all([
        source.unseen
          ? null
          : source.thumbnail(selected[view], edge, controller.signal),
        exportArtboardRaster({
          artboard: board,
          locale: prepared.locale,
          format: 'png',
          pixelRatio: Math.min(2, edge / Math.max(board.width, board.height)),
          transparent: false,
        }),
      ]);
      if (!controller.signal.aborted)
        setImages({
          before: before ? keepUrl(before) : undefined,
          after: keepUrl(after),
        });
    })().catch((cause) => {
      if (!controller.signal.aborted)
        console.warn('[Calqo] no comparison for this page', cause);
    });
    return () => controller.abort();
  }, [prepared, source, view, selected]);

  const decide = (key: string, choice: Choice) => {
    if (!prepared?.choose) return;
    const next = new Map(choices).set(key, choice);
    setChoices(next);
    try {
      const result = prepared.choose(next);
      held.current.prepared = result;
      setPrepared(result);
    } catch (cause) {
      console.error('[Calqo] update could not be prepared', cause);
      setError(errorCode(cause));
    }
  };

  const back = () => {
    void held.current.prepared?.discard();
    held.current.prepared = undefined;
    setPrepared(null);
    setStage('choose');
  };

  const commit = async () => {
    if (!prepared) return;
    const result = await prepared.commit().catch((cause) => {
      console.error('[Calqo] design could not be added', cause);
      setError(errorCode(cause));
      return null;
    });
    if (!result) return;
    if (!place && !updating) onOpened?.();
    if (result.report.entries.length && !phone)
      useUiStore.getState().setInterchangeReport(result);
    close();
  };

  const choose = (index: number) => {
    if (place) setSelected([index]);
    else
      setSelected((current) =>
        current.includes(index)
          ? current.filter((i) => i !== index)
          : [...current, index].sort((a, b) => a - b),
      );
  };

  const missingFonts = facts?.fonts.filter((font) => !font.match) ?? [];
  const skipped = prepared?.report.entries.some((e) => e.outcome === 'skipped');
  const title = t(
    updating
      ? 'interchange.figma.updateTitle'
      : place
        ? 'interchange.placeTitle'
        : 'interchange.openTitle',
  );
  const busy = stage === 'reading' || stage === 'converting';
  const number = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 0,
  });

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="interchange-title"
      className="glass glass-strong flex max-h-[88vh] w-[min(720px,calc(100vw-3rem))] flex-col rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="interchange-title"
            className="text-[16px] font-semibold text-[var(--calqo-text)]"
          >
            {title}
          </h2>
          <p className="mt-0.5 truncate text-[12px] text-[var(--calqo-text-3)]">
            {source
              ? `${source.name} · ${APPS[source.figma?.manifest.app ?? source.format] ?? source.format.toUpperCase()} · ${t('interchange.pageCount', { count: source.pages.length })}`
              : t('interchange.formats')}
          </p>
        </div>
        <GlassIconButton label={t('export.close')} onClick={close}>
          <X size={15} />
        </GlassIconButton>
      </header>

      <input
        ref={inputRef}
        type="file"
        accept={DESIGN_ACCEPT}
        className="hidden"
        data-testid="interchange-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void start(file);
          event.currentTarget.value = '';
        }}
      />

      <div className="calqo-scroll min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        {error && (
          <p
            role="alert"
            className="rounded-[var(--calqo-radius-sm)] bg-[#FF5F57]/10 px-3 py-2 text-[12px] text-[var(--calqo-text)]"
          >
            {t(`interchange.error.${error}`)}
          </p>
        )}

        {stage === 'pick' && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const file = event.dataTransfer.files[0];
              if (file) void start(file);
            }}
            className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-[var(--calqo-radius-md)] border border-dashed border-[var(--calqo-divider)] text-[13px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]"
          >
            <FileUp size={22} />
            {t('interchange.pick')}
            <span className="text-[11.5px] text-[var(--calqo-text-3)]">
              {t('interchange.pickHint')}
            </span>
          </button>
        )}

        {busy && (
          <p
            role="status"
            className="py-16 text-center text-[13px] text-[var(--calqo-text-2)]"
          >
            {t(
              stage === 'reading'
                ? 'interchange.reading'
                : 'interchange.converting',
            )}
          </p>
        )}

        {stage === 'choose' && source && (
          <>
            <section>
              {source.pages.length > 1 && (
                <div className="mb-2 flex items-center justify-between gap-2 text-[12px] text-[var(--calqo-text-2)]">
                  <span>
                    {t(
                      place
                        ? 'interchange.chooseOne'
                        : 'interchange.choosePages',
                    )}
                  </span>
                  {!place && (
                    <GlassButton
                      variant="ghost"
                      onClick={() =>
                        setSelected(
                          source.pages
                            .map((_, i) => i)
                            .slice(0, LIMITS.selectedPages),
                        )
                      }
                    >
                      {t('interchange.selectAll')}
                    </GlassButton>
                  )}
                </div>
              )}
              <div
                role={place ? 'radiogroup' : 'group'}
                aria-label={t('interchange.pages')}
                className="calqo-scroll grid max-h-56 grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2 overflow-y-auto p-0.5"
              >
                {source.pages.map((page, i) => (
                  <button
                    key={i}
                    type="button"
                    role={place ? 'radio' : 'checkbox'}
                    aria-checked={selected.includes(i)}
                    aria-label={t('interchange.page', { name: page.name })}
                    onClick={() => choose(i)}
                    className={`flex flex-col items-center gap-1 rounded-[var(--calqo-radius-sm)] border p-1.5 text-[11px] ${
                      selected.includes(i)
                        ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)]'
                        : 'border-[var(--calqo-divider)]'
                    } text-[var(--calqo-text-2)]`}
                  >
                    <span className="grid h-20 w-full place-items-center">
                      {thumbs[i] && (
                        <img
                          src={thumbs[i]}
                          alt=""
                          className="max-h-20 max-w-full bg-white shadow-sm"
                        />
                      )}
                    </span>
                    <span className="w-full truncate text-center">
                      {page.name}
                    </span>
                    <span className="text-[var(--calqo-text-3)]">
                      {number.format(page.width * factor)} ×{' '}
                      {number.format(page.height * factor)} px
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <section className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {!source.flat && !source.unseen && (
                <GlassSegmentedControl
                  ariaLabel={t('interchange.mode')}
                  value={appearance ? 'appearance' : 'editable'}
                  onChange={(value) => setAppearance(value === 'appearance')}
                  options={[
                    { value: 'editable', label: t('interchange.editable') },
                    { value: 'appearance', label: t('interchange.appearance') },
                  ]}
                />
              )}
              {source.points && (
                <label className="flex items-center gap-2 text-[12px] text-[var(--calqo-text-2)]">
                  {t('interchange.scale')}
                  <select
                    value={scale}
                    onChange={(event) => setScale(event.target.value)}
                    className={field}
                  >
                    {SCALES.map(({ value }) => (
                      <option key={value} value={value}>
                        {t(`interchange.scales.${value}`)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <p className="w-full text-[11.5px] text-[var(--calqo-text-3)]">
                {t(
                  appearance
                    ? 'interchange.appearanceHint'
                    : phone
                      ? 'interchange.phoneHint'
                      : 'interchange.editableHint',
                )}
              </p>
            </section>

            {canUpdate && (
              <section className="space-y-2">
                <GlassSegmentedControl
                  ariaLabel={t('interchange.figma.target')}
                  value={updating ? 'update' : 'copy'}
                  onChange={(value) => setUpdate(value === 'update')}
                  options={[
                    {
                      value: 'copy',
                      label: t(
                        place
                          ? 'interchange.figma.placeCopy'
                          : 'interchange.figma.openCopy',
                      ),
                    },
                    {
                      value: 'update',
                      label: t('interchange.figma.update', {
                        count: linked.length,
                      }),
                    },
                  ]}
                />
                <p className="text-[11.5px] text-[var(--calqo-text-3)]">
                  {updating
                    ? t('interchange.figma.updateHint', {
                        names: linked.map((board) => board!.name).join(', '),
                      })
                    : t('interchange.figma.copyHint')}
                </p>
              </section>
            )}

            {source.consent && (
              <label className="flex items-start gap-2 text-[12px] text-[var(--calqo-text)]">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(event) => setAgreed(event.target.checked)}
                  className="mt-0.5 accent-[var(--calqo-accent)]"
                />
                {t(`interchange.consent.${source.consent.code}`, {
                  detail: source.consent.detail,
                })}
              </label>
            )}

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px] text-[var(--calqo-text-2)]">
              <dt className="text-[var(--calqo-text-3)]">
                {t('interchange.colors')}
              </dt>
              <dd>
                {source.colors.join(', ') || t('interchange.unknownColors')}
              </dd>
              <dt className="text-[var(--calqo-text-3)]">
                {t('interchange.objects')}
              </dt>
              <dd aria-live="polite">
                {facts
                  ? number.format(facts.objects)
                  : selected.length
                    ? t('interchange.checking')
                    : '–'}
              </dd>
              <dt className="text-[var(--calqo-text-3)]">
                {t('interchange.memory')}
              </dt>
              <dd>
                {facts
                  ? t('interchange.megabytes', {
                      size: number.format(
                        Math.ceil(facts.memory / 1024 / 1024),
                      ),
                    })
                  : '–'}
              </dd>
            </dl>

            {missingFonts.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-[12px] font-semibold text-[var(--calqo-text)]">
                  {t('interchange.missingFonts')}
                </h3>
                {missingFonts.map(({ family }) => (
                  <label
                    key={family}
                    className="flex items-center justify-between gap-3 text-[12px] text-[var(--calqo-text-2)]"
                  >
                    <span className="truncate">{family}</span>
                    <select
                      aria-label={t('interchange.replaceFont', {
                        name: family,
                      })}
                      value={replacements.get(family) ?? 'Inter'}
                      onChange={(event) =>
                        setReplacements(
                          new Map(replacements).set(family, event.target.value),
                        )
                      }
                      className={`${field} w-48`}
                    >
                      {fontList.map((name) => (
                        <option key={name}>{name}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </section>
            )}

            {!!facts?.links.length && (
              <section className="space-y-1.5">
                <h3 className="text-[12px] font-semibold text-[var(--calqo-text)]">
                  {t('interchange.missingLinks')}
                </h3>
                {facts.links.map((link) => (
                  <label
                    key={link}
                    className="flex items-center justify-between gap-3 text-[12px] text-[var(--calqo-text-2)]"
                  >
                    <span className="truncate">{link}</span>
                    <span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--calqo-radius-sm)] px-3 text-[var(--calqo-accent)] focus-within:ring-2 focus-within:ring-[var(--calqo-accent-ring)] hover:bg-[var(--calqo-hover)]">
                      <Link2 size={13} />
                      {links.get(link)?.name ?? t('interchange.find')}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        aria-label={t('interchange.findLink', { name: link })}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) setLinks(new Map(links).set(link, file));
                        }}
                      />
                    </span>
                  </label>
                ))}
              </section>
            )}
          </>
        )}

        {stage === 'review' && prepared && (
          <>
            {prepared.boards.length > 1 && (
              <label className="flex items-center gap-2 text-[12px] text-[var(--calqo-text-2)]">
                {t('interchange.compare')}
                <select
                  value={view}
                  onChange={(event) => setView(Number(event.target.value))}
                  className={field}
                >
                  {prepared.boards.map((board, i) => (
                    <option key={board.id} value={i}>
                      {board.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <BeforeAfter
              before={source?.unseen ? undefined : images?.before}
              alone={source?.unseen}
              after={images?.after}
              ratio={prepared.boards[view].width / prepared.boards[view].height}
            />
            {prepared.changes && (
              <ChangeList
                changes={prepared.changes}
                choices={choices}
                onChoose={decide}
              />
            )}
            <ReportCounts entries={prepared.report.entries} />
            <ReportList entries={prepared.report.entries} />
          </>
        )}
      </div>

      {stage !== 'pick' && (
        <footer className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {stage === 'review' && prepared && (
            <>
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
              <GlassButton onClick={() => void saveReport(prepared.report)}>
                {t('interchange.saveReport')}
              </GlassButton>
              <GlassButton onClick={back}>{t('interchange.back')}</GlassButton>
              <GlassButton
                variant="primary"
                disabled={
                  (skipped && !accepted) || prepared.changes?.length === 0
                }
                onClick={() => void commit()}
              >
                {t(
                  updating
                    ? 'interchange.figma.confirmUpdate'
                    : place
                      ? 'interchange.confirmPlace'
                      : 'interchange.confirmOpen',
                )}
              </GlassButton>
            </>
          )}
          {stage === 'choose' && (
            <>
              <GlassButton onClick={() => inputRef.current?.click()}>
                {t('interchange.otherFile')}
              </GlassButton>
              <GlassButton
                variant="primary"
                disabled={!facts || (!!source?.consent && !agreed)}
                onClick={() => void convert()}
              >
                {t('interchange.continue')}
              </GlassButton>
            </>
          )}
          {busy && (
            <GlassButton
              onClick={() => {
                held.current.task?.abort();
                setStage(source ? 'choose' : 'pick');
              }}
            >
              {t('interchange.cancel')}
            </GlassButton>
          )}
        </footer>
      )}
    </ModalOverlay>
  );
}
