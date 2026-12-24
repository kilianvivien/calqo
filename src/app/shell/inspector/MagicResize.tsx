import { Scaling, Maximize, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, GlassDisclosure } from '@/components/glass';
import {
  ARTBOARD_PRESET_LIST,
  SCREEN_PRESET_LIST,
  type CalqoProject,
  type CalqoArtboard,
  type CalqoLayer,
  type ArtboardPreset,
  type ResizeHints,
} from '@/lib/schema';
import { rasterBudgetError } from '@/lib/schema/budgets';
import { getActiveProvider } from '@/editor/ai/providerRegistry';
import { suggestAnchors } from '@/editor/resize/resizeAssist';
import { inferHints, resizeWarnings } from '@/editor/resize/magicResize';
import { useSettled } from '@/lib/utils/interaction';
import { openIssues, runPreflight } from '@/editor/preflight/preflight';
import { useUiStore } from '@/lib/state/uiStore';
import {
  magicResize,
  setActiveArtboard,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';
import {
  collectCanvasFontFaces,
  loadCanvasFontFaces,
} from '@/editor/canvas/canvasFonts';

const field =
  'w-full min-w-0 rounded-lg bg-[var(--calqo-glass-thin)] border border-[var(--calqo-divider)] px-2 py-1.5';

export function ResizeConstraints({
  projectId,
  board,
  layer,
}: {
  projectId: string;
  board: CalqoArtboard;
  layer: CalqoLayer;
}) {
  const { t } = useTranslation('editor');
  const hints = layer.resizeHints ?? inferHints(layer, board);
  const change = (resizeHints?: ResizeHints) =>
    updateLayerInActiveArtboard(projectId, layer.id, { resizeHints });
  return (
    <GlassDisclosure icon={Scaling} title={t('resize.constraints')}>
      {(['horizontal', 'vertical'] as const).map((axis) => (
        <label key={axis} className="mt-2 block">
          {t('resize.' + axis)}
          <select
            className={field}
            value={hints[axis]}
            onChange={(e) => change({ ...hints, [axis]: e.target.value })}
          >
            {['start', 'center', 'end', 'scale'].map((mode) => (
              <option key={mode} value={mode}>
                {t(
                  'resize.' +
                    (mode === 'start' || mode === 'end' ? axis + mode : mode),
                )}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="my-2 flex items-center gap-2">
        <input
          type="checkbox"
          checked={hints.keepAspect}
          onChange={(e) => change({ ...hints, keepAspect: e.target.checked })}
        />
        {t('resize.aspect')}
      </label>
      <GlassButton disabled={!layer.resizeHints} onClick={() => change()}>
        {t('resize.auto')}
      </GlassButton>
    </GlassDisclosure>
  );
}

export function MagicResize({
  project,
  source,
}: {
  project: CalqoProject;
  source: CalqoArtboard;
}) {
  const { t } = useTranslation('editor');
  const [targets, setTargets] = useState<ArtboardPreset[]>([]);
  const [width, setWidth] = useState(''),
    [height, setHeight] = useState('');
  const [linked, setLinked] = useState(false),
    [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const w = Number(width),
    h = Number(height),
    customId = 'custom-' + w + 'x' + h;
  const custom = targets.filter((t) => t.id.startsWith('custom-'));
  const toggle = (target: ArtboardPreset) =>
    setTargets((prev) =>
      prev.some((p) => p.id === target.id)
        ? prev.filter((p) => p.id !== target.id)
        : [...prev, target],
    );
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      await loadCanvasFontFaces(collectCanvasFontFaces(source));
      const provider = ai ? getActiveProvider() : null;
      if (ai && !provider) {
        setError('setup');
        return;
      }
      const hints = provider
        ? await suggestAnchors(provider, source)
        : undefined;
      const copies = magicResize(project.id, source, targets, linked, hints);
      if (!copies.length) {
        setError('failed');
        return;
      }
      setIds(copies);
      setTargets([]);
    } catch {
      setError(ai ? 'aiFailed' : 'failed');
    } finally {
      setBusy(false);
    }
  };
  const boards = project.artboards.filter((b) => ids.includes(b.id));
  const settled = useSettled(project);
  // The full preflight for the new sizes: clipping, collisions, contrast,
  // platform zones and the rest, in every language.
  const checks = useMemo(
    () =>
      ids.length
        ? openIssues(settled, runPreflight(settled, { artboardIds: ids })).filter(
            (issue) => issue.severity !== 'info',
          )
        : [],
    [settled, ids],
  );
  return (
    <GlassDisclosure icon={Maximize} title={t('resize.title')} className="mb-3">
      {boards.length > 0 && (
        <div className="mb-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="font-semibold">{t('resize.review')}</p>
            <GlassButton
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={() => useUiStore.getState().setReviewOpen(true)}
            >
              {t('resize.openReview')}
            </GlassButton>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {boards.map((board) => {
              const warnings = resizeWarnings(board, project.contentLocales);
              const count = checks.filter((issue) => issue.artboardId === board.id).length;
              return (
                <button
                  type="button"
                  className={
                    field +
                    ' flex flex-col items-center justify-center gap-1 hover:bg-[var(--calqo-hover)]'
                  }
                  key={board.id}
                  onClick={() => setActiveArtboard(board.id)}
                >
                  <ArtboardThumbnail
                    project={project}
                    artboard={board}
                    maxWidth={82}
                    maxHeight={96}
                  />
                  <span className="w-full truncate">
                    {board.name.split(' → ').at(-1)}
                  </span>
                  <span>
                    {board.width} × {board.height}
                  </span>
                  {count > 0 && (
                    <span className="text-[#B7791F]">{t('resize.checks', { count })}</span>
                  )}
                  {warnings.length > 0 && (
                    <span className="text-[var(--calqo-text-2)]">
                      {t('resize.warning', {
                        names: warnings.map((l) => l.name).join(', '),
                      })}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <fieldset disabled={busy} className="grid min-w-0 gap-2">
        <legend className="mb-1 w-full truncate text-[var(--calqo-text-2)]">
          {source.name} · {source.width} × {source.height}
        </legend>
        <div className="tool-options calqo-scroll max-h-60 overflow-y-auto">
          {[
            ...ARTBOARD_PRESET_LIST,
            ...SCREEN_PRESET_LIST,
            ...custom,
          ].map((p) => {
            const name = p.id.startsWith('custom-')
              ? t('resize.custom')
              : t('presets.' + p.id, { defaultValue: p.name });
            return (
              <label
                className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-1 hover:bg-[var(--calqo-hover)]"
                key={p.id}
              >
                <input
                  type="checkbox"
                  checked={targets.some((x) => x.id === p.id)}
                  onChange={() => toggle({ ...p, name })}
                />
                <span className="min-w-0 flex-1">{name}</span>
                <span className="text-[11px] tabular-nums text-[var(--calqo-text-2)]">
                  {p.width} × {p.height}
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex items-center gap-1">
          <input
            type="number"
            min="1"
            className={field}
            aria-label={t('resize.width')}
            placeholder={t('resize.width')}
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
          ×
          <input
            type="number"
            min="1"
            className={field}
            aria-label={t('resize.height')}
            placeholder={t('resize.height')}
            value={height}
            onChange={(e) => setHeight(e.target.value)}
          />
          <GlassButton
            className="shrink-0"
            aria-label={t('resize.add')}
            disabled={
              !Number.isInteger(w) ||
              !Number.isInteger(h) ||
              rasterBudgetError(w, h, 1) ||
              custom.some((c) => c.id === customId)
            }
            onClick={() => {
              toggle({
                id: customId,
                name: t('resize.custom'),
                width: w,
                height: h,
              });
              setWidth('');
              setHeight('');
            }}
          >
            <Plus size={15} aria-hidden="true" />
          </GlassButton>
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => setLinked(e.target.checked)}
          />
          {t('resize.link')}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={ai}
            onChange={(e) => setAi(e.target.checked)}
          />
          {t('resize.ai')}
        </label>
        {ai && (
          <p className="text-[var(--calqo-text-2)]">{t('resize.disclosure')}</p>
        )}
        {error && <p role="alert">{t('resize.' + error)}</p>}
        <GlassButton
          className="min-h-10"
          variant="primary"
          loading={busy}
          disabled={!targets.length || busy}
          onClick={run}
        >
          {t('resize.create', { count: targets.length })}
        </GlassButton>
      </fieldset>
    </GlassDisclosure>
  );
}
