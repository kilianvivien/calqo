import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, GlassSlider } from '@/components/glass';
import { listBrandProfiles } from '@/editor/brand/brandService';
import { MotionThumbnail } from '@/editor/canvas/MotionThumbnail';
import { applyMotionTheme } from '@/editor/commands/themeCommands';
import { runPreflight } from '@/editor/preflight/preflight';
import {
  MOTION_THEMES,
  currentMotion,
  entranceEnd,
  handMadeMotion,
  motionUnits,
  themeFromDesign,
  withMotion,
  type MotionLayerChoice,
  type MotionTheme,
  type SavedMotionTheme,
} from '@/editor/themes/motionThemes';
import { listSavedMotionThemes, saveTheme } from '@/editor/themes/themeLibrary';
import {
  LAYER_ROLES,
  MOTION_INTENSITY,
  MOTION_PACE,
  type CalqoArtboard,
  type LayerRole,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { useUiStore } from '@/lib/state/uiStore';
import { card, cardState, note, type ThemeTabProps } from './themeCards';

type Choices = Record<string, MotionLayerChoice>;

/** Animate the design with a theme, and watch it before anything changes. */
export function MotionTab({
  project,
  artboard,
  artboardIds,
  close,
  themeId,
}: ThemeTabProps & { themeId?: string }) {
  const { t, i18n } = useTranslation('editor');
  const setToast = useUiStore((s) => s.setToast);
  const [found] = useState(() => currentMotion(project, artboardIds));
  const [picked, setPicked] = useState(themeId ?? found.id);
  const [pace, setPace] = useState(found.pace);
  const [intensity, setIntensity] = useState(found.intensity);
  const [replaceCustom, setReplaceCustom] = useState(false);
  const [choices, setChoices] = useState<Choices>({});
  const [mine, setMine] = useState<SavedMotionTheme[]>([]);
  /** Brand names by the theme attached to them. */
  const [brands, setBrands] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    let active = true;
    void Promise.all([listSavedMotionThemes(), listBrandProfiles()]).then(
      ([saved, profiles]) => {
        if (!active) return;
        setMine(saved);
        setBrands(
          new Map(
            profiles.flatMap(({ name, motionThemeId }) =>
              motionThemeId ? [[motionThemeId, name] as const] : [],
            ),
          ),
        );
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  // The brand's own theme comes first, then the saved ones.
  const themes = useMemo<MotionTheme[]>(
    () =>
      [...mine, ...MOTION_THEMES].sort(
        (a, b) => Number(brands.has(b.id)) - Number(brands.has(a.id)),
      ),
    [mine, brands],
  );
  const theme =
    themes.find((item) => item.id === picked) ??
    themes.find((item) => brands.has(item.id)) ??
    MOTION_THEMES[0];
  const nameOf = (item: MotionTheme) =>
    item.name ?? t(`themes.motions.${item.id}`);

  const byHand = useMemo(
    () => handMadeMotion(project, artboardIds).length,
    [project, artboardIds],
  );
  const options = useMemo(
    () => ({
      theme,
      pace,
      intensity,
      artboardIds,
      replaceCustom,
      layers: choices,
    }),
    [theme, pace, intensity, artboardIds, replaceCustom, choices],
  );
  const next = useMemo(() => withMotion(project, options), [project, options]);
  const board = next.artboards.find((b) => b.id === artboard.id) ?? artboard;
  const settled = useDeferredValue(next);
  const { hard, jumps } = useMemo(() => {
    const issues = runPreflight(settled, {
      artboardIds: artboardIds ?? settled.artboards.map((b) => b.id),
    });
    const count = (...kinds: string[]) =>
      new Set(
        issues
          .filter((issue) => kinds.includes(issue.kind))
          .map((issue) => issue.layerId ?? issue.artboardId),
      ).size;
    return {
      hard: count('readingTime', 'sceneReadingTime'),
      jumps: count('loopJump'),
    };
  }, [settled, artboardIds]);
  const seconds = (ms = 5000) =>
    (ms / 1000).toLocaleString(i18n.language, { maximumFractionDigits: 1 });

  return (
    <>
      <div className="calqo-scroll -m-1 grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-1 md:grid-cols-[300px_minmax(0,1fr)] md:overflow-hidden">
        <div className="space-y-2 md:-m-1 md:overflow-y-auto md:p-1">
          <div className="grid min-h-[180px] place-items-center rounded-[var(--calqo-radius-md)] bg-[var(--calqo-workspace)] p-2 md:min-h-[300px]">
            <MotionThumbnail
              project={next}
              artboard={board}
              maxWidth={280}
              maxHeight={window.innerWidth < 768 ? 180 : 330}
              playable
            />
          </div>
          <TuningSlider
            label={t('themes.pace')}
            range={MOTION_PACE}
            value={pace}
            onChange={setPace}
            hint={t('themes.paceHint', {
              percent: pace,
              seconds: seconds(entranceEnd(board)),
            })}
          />
          <TuningSlider
            label={t('themes.intensity')}
            range={MOTION_INTENSITY}
            value={intensity}
            onChange={setIntensity}
            hint={t('themes.intensityHint', { percent: intensity })}
          />
          <div className={note} role="status">
            <p>
              {t('themes.sceneLength', {
                seconds: seconds(board.timing?.duration),
              })}
            </p>
            {hard > 0 && (
              <p className="text-[var(--calqo-text)]">
                {t('themes.tooShort', { count: hard })}
              </p>
            )}
            {jumps > 0 && <p>{t('themes.loops', { count: jumps })}</p>}
          </div>
        </div>
        <div className="calqo-scroll min-h-0 space-y-3 md:-m-1 md:overflow-y-auto md:p-1">
          <div
            role="radiogroup"
            aria-label={t('themes.motion')}
            className="grid gap-2 sm:grid-cols-2"
          >
            {themes.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={item.id === theme.id}
                onClick={() => setPicked(item.id)}
                className={`${card} ${cardState(item.id === theme.id)} px-3 py-2`}
              >
                <span className="block truncate text-[12.5px] font-semibold text-[var(--calqo-text)]">
                  {nameOf(item)}
                </span>
                <span className={note}>
                  {brands.has(item.id)
                    ? t('themes.ofBrand', { name: brands.get(item.id) })
                    : item.name
                      ? t('themes.savedMotion')
                      : t(`themes.motionHints.${item.id}`)}
                </span>
              </button>
            ))}
          </div>
          {byHand > 0 && (
            <label className="flex items-start gap-2 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-accent-ring)] p-2 text-[12px] text-[var(--calqo-text)]">
              <input
                type="checkbox"
                checked={replaceCustom}
                onChange={(event) => setReplaceCustom(event.target.checked)}
                className="mt-0.5 accent-[var(--calqo-accent)]"
              />
              <span>
                {t('themes.replace', { count: byHand })}
                <span className={`block ${note}`}>
                  {t(replaceCustom ? 'themes.replaceOn' : 'themes.replaceOff')}
                </span>
              </span>
            </label>
          )}
          <LayerChoices
            board={board}
            onChange={(id, choice) =>
              setChoices((all) => ({ ...all, [id]: { ...all[id], ...choice } }))
            }
          />
          <SaveMotion
            project={project}
            artboard={artboard}
            onSaved={(saved) => {
              setMine((all) => [saved, ...all]);
              setPicked(saved.id);
            }}
          />
        </div>
      </div>
      <footer className="mt-4 flex justify-end gap-2">
        <GlassButton variant="ghost" onClick={close}>
          {t('typo.cancel')}
        </GlassButton>
        <GlassButton
          variant="primary"
          onClick={() => {
            applyMotionTheme(project.id, options);
            setToast(t('themes.applied', { name: nameOf(theme) }));
            close();
          }}
        >
          {t('themes.apply')}
        </GlassButton>
      </footer>
    </>
  );
}

function TuningSlider({
  label,
  range,
  value,
  onChange,
  hint,
}: {
  label: string;
  range: { min: number; max: number; step: number };
  value: number;
  onChange: (value: number) => void;
  hint: string;
}) {
  return (
    <label className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 text-[12px] text-[var(--calqo-text)]">
      {label}
      <GlassSlider
        {...range}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        onDoubleClick={() => onChange(100)}
        className="w-full cursor-pointer accent-[var(--calqo-accent)]"
      />
      <span className={`col-start-2 ${note}`}>{hint}</span>
    </label>
  );
}

/** What each object on the board is taken for, and which ones stay still. The
 * corrections are applied with the theme, in the same undo step. */
function LayerChoices({
  board,
  onChange,
}: {
  board: CalqoArtboard;
  onChange: (id: string, choice: MotionLayerChoice) => void;
}) {
  const { t } = useTranslation('editor');
  const layers = useMemo(
    () => board.layers.filter((layer) => layer.visible).reverse(),
    [board],
  );
  /** What Calqo would take each layer for by itself. */
  const automatic = useMemo(
    () =>
      new Map(
        layers.map((layer) => {
          const { role: _role, ...plain } = layer;
          const unit = motionUnits({
            ...board,
            layers: board.layers.map((other) =>
              other === layer ? (plain as typeof layer) : other,
            ),
          }).find((item) => item.layer.id === layer.id);
          return [layer.id, unit?.role ?? 'background'];
        }),
      ),
    [board, layers],
  );
  return (
    <details className="rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] text-[12px] text-[var(--calqo-text)]">
      <summary className="cursor-pointer px-2.5 py-2 font-medium">
        {t('themes.layers')}
      </summary>
      <p className={`px-2.5 ${note}`}>{t('themes.layersHint')}</p>
      <ul className="p-1.5">
        {layers.map((layer) => (
          <li
            key={layer.id}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 px-1 py-1"
          >
            <span className="truncate" title={layer.name}>
              {layer.name}
            </span>
            <select
              aria-label={t('themes.roleOf', { name: layer.name })}
              value={layer.role ?? ''}
              disabled={layer.locked}
              onChange={(event) =>
                onChange(layer.id, {
                  role: (event.target.value || null) as LayerRole | null,
                })
              }
              className="field h-7 min-w-0 px-1.5 text-[11.5px]"
            >
              <option value="">
                {t('themes.roleAuto', {
                  role: t(`themes.roles.${automatic.get(layer.id)}`),
                })}
              </option>
              {LAYER_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`themes.roles.${role}`)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-[11.5px]">
              <input
                type="checkbox"
                aria-label={t('themes.stillOf', { name: layer.name })}
                checked={layer.locked || (layer.still ?? false)}
                disabled={layer.locked}
                onChange={(event) =>
                  onChange(layer.id, { still: event.target.checked })
                }
                className="accent-[var(--calqo-accent)]"
              />
              {t('themes.stillShort')}
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Keep the motion of this design as a theme for other designs. */
function SaveMotion({
  project,
  artboard,
  onSaved,
}: {
  project: ThemeTabProps['project'];
  artboard: CalqoArtboard;
  onSaved: (theme: SavedMotionTheme) => void;
}) {
  const { t } = useTranslation('editor');
  const setToast = useUiStore((s) => s.setToast);
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);
  const made = useMemo(
    () => themeFromDesign(project, artboard, { id: 'new', name: 'new' }),
    [project, artboard],
  );
  if (!made) return null;
  const save = async () => {
    setFailed(false);
    try {
      const saved = await saveTheme({
        ...made.theme,
        id: createId('lib'),
        name: name.trim(),
      });
      setName('');
      setToast(t('themes.motionSaved', { name: saved.name }));
      onSaved(saved);
    } catch {
      setFailed(true);
    }
  };
  return (
    <form
      className="space-y-1.5 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] p-2.5 text-[12px] text-[var(--calqo-text)]"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) void save();
      }}
    >
      <p className="font-medium">{t('themes.saveMotion')}</p>
      <p className={note}>{t('themes.saveMotionHint')}</p>
      {made.skipped > 0 && (
        <p className={note}>
          {t('themes.keyframesLost', { count: made.skipped })}
        </p>
      )}
      <div className="flex gap-2">
        <input
          value={name}
          maxLength={64}
          aria-label={t('themes.motionName')}
          placeholder={t('themes.motionName')}
          onChange={(event) => setName(event.target.value)}
          className="field h-8 min-w-0 flex-1 px-2"
        />
        <GlassButton type="submit" disabled={!name.trim()}>
          {t('themes.save')}
        </GlassButton>
      </div>
      {failed && <p role="alert">{t('library.failed')}</p>}
    </form>
  );
}
