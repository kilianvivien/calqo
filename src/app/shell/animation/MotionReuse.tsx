import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, ClipboardPaste, Copy, Play, Trash2 } from 'lucide-react';
import type { CalqoArtboard, CalqoProject, LayerAnimation } from '@/lib/schema';
import { cn } from '@/lib/utils/cn';
import { useReducedMotion } from '@/lib/utils/reducedMotion';
import { useUiStore } from '@/lib/state/uiStore';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { useTimelineStore } from '@/lib/state/timelineStore';
import { applyLayerAnimations } from '@/editor/commands/projectCommands';
import { findLayerInArtboard } from '@/editor/utils/layers';
import { sceneDurationOfArtboard } from '@/editor/animation/timeline';
import {
  planMotionTransfer,
  type TimingMode,
  type TransferPlan,
} from '@/editor/animation/motionTransfer';
import {
  createMotionPreset,
  planMotionPreset,
  useMotionPresetStore,
} from '@/editor/animation/motionPresetStore';

function toPreview(plan: TransferPlan): Record<string, LayerAnimation> {
  const preview: Record<string, LayerAnimation> = {};
  for (const [id, animation] of plan.animations) preview[id] = animation;
  return preview;
}

const sectionTitle = 'eyebrow';
const smallButton =
  'inline-flex items-center gap-1.5 rounded-[var(--calqo-radius-sm)] px-2 py-1 text-[11.5px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-40';

/**
 * Copy motion between layers and keep reusable motion presets on this device
 * (roadmap 1.2, Phase 1 §2–3). Pasting previews the replacement on the canvas
 * first; Apply commits it as one undo step and Cancel leaves the project as it
 * was.
 */
export function MotionReuse({
  project,
  artboard,
  selectedIds,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  selectedIds: string[];
}) {
  const { t } = useTranslation('editor');
  const setToast = useUiStore((s) => s.setToast);
  const clipboard = useTimelineStore((s) => s.clipboard);
  const setClipboard = useTimelineStore((s) => s.setClipboard);
  const staggerSettings = useTimelineStore((s) => s.stagger);
  const presets = useMotionPresetStore((s) => s.items);
  const loadPresets = useMotionPresetStore((s) => s.load);
  const addPreset = useMotionPresetStore((s) => s.add);
  const removePreset = useMotionPresetStore((s) => s.remove);
  const setPreviewAnimations = useAnimationPlaybackStore(
    (s) => s.setPreviewAnimations,
  );
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const play = useAnimationPlaybackStore((s) => s.play);
  const pause = useAnimationPlaybackStore((s) => s.pause);

  const reduced = useReducedMotion();
  const [pasteMode, setPasteMode] = useState<TimingMode | null>(null);
  const [saving, setSaving] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [includeStagger, setIncludeStagger] = useState(false);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const single =
    selectedIds.length === 1
      ? findLayerInArtboard(artboard, selectedIds[0])
      : null;
  const source = single?.animation ? single : null;

  const pastePlan = useMemo(
    () =>
      pasteMode && clipboard
        ? planMotionTransfer(artboard, selectedIds, clipboard, pasteMode)
        : null,
    [pasteMode, clipboard, artboard, selectedIds],
  );

  // Live preview of a pending paste; cleared on cancel/apply/unmount.
  useEffect(() => {
    if (!pastePlan) return;
    setPreviewAnimations(toPreview(pastePlan));
    seek(0);
    if (reduced) pause();
    else play();
  }, [pastePlan, setPreviewAnimations, seek, play, pause, reduced]);
  // The preview of a saved preset stops with Reduce Motion too.
  useEffect(() => {
    if (reduced && useAnimationPlaybackStore.getState().previewAnimations)
      pause();
  }, [reduced, pause]);
  useEffect(() => () => setPreviewAnimations(null), [setPreviewAnimations]);

  const endPreview = () => {
    pause();
    setPreviewAnimations(null);
  };

  const commit = (plan: TransferPlan): boolean => {
    if (plan.animations.size === 0) return false;
    const result = applyLayerAnimations(project.id, plan.animations);
    if (!result.ok) {
      setToast(t(`animate.errors.${result.code}`));
      return false;
    }
    endPreview();
    return true;
  };

  const copy = () => {
    if (!source?.animation) return;
    setClipboard({
      animation: structuredClone(source.animation),
      sceneDuration: sceneDurationOfArtboard(artboard),
      artboard: { width: artboard.width, height: artboard.height },
      sourceName: source.name,
    });
    setToast(t('animate.reuse.copied', { name: source.name }));
  };

  const savePreset = () => {
    if (!source?.animation) return;
    addPreset(
      createMotionPreset(
        presetName || source.name,
        source.animation,
        artboard,
        includeStagger ? staggerSettings : undefined,
      ),
    );
    setSaving(false);
    setPresetName('');
    setToast(t('animate.reuse.saved'));
  };

  const previewPreset = (id: string) => {
    const preset = presets.find((item) => item.id === id);
    if (!preset || selectedIds.length === 0) return;
    setPreviewAnimations(
      toPreview(planMotionPreset(preset, artboard, selectedIds)),
    );
    seek(0);
    if (!reduced) play();
  };

  const applyPreset = (id: string) => {
    const preset = presets.find((item) => item.id === id);
    if (!preset) return;
    const plan = planMotionPreset(preset, artboard, selectedIds);
    if (!commit(plan)) setToast(t('animate.reuse.nothingApplies'));
  };

  if (!source && !clipboard && presets.length === 0) return null;

  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t('animate.reuse.title')}
    >
      <h3 className={sectionTitle}>{t('animate.reuse.title')}</h3>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          className={smallButton}
          disabled={!source}
          onClick={copy}
        >
          <Copy size={12} />
          {t('animate.reuse.copy')}
        </button>
        <button
          type="button"
          className={smallButton}
          disabled={!clipboard || selectedIds.length === 0}
          onClick={() => setPasteMode(pasteMode ? null : 'preserve')}
          aria-expanded={!!pasteMode}
          title={
            clipboard
              ? t('animate.reuse.pasteFrom', { name: clipboard.sourceName })
              : undefined
          }
        >
          <ClipboardPaste size={12} />
          {t('animate.reuse.paste')}
        </button>
        <button
          type="button"
          className={smallButton}
          disabled={!source}
          onClick={() => setSaving((v) => !v)}
          aria-expanded={saving}
        >
          <Bookmark size={12} />
          {t('animate.reuse.savePreset')}
        </button>
      </div>

      {pasteMode && pastePlan && (
        <div
          role="dialog"
          aria-label={t('animate.reuse.pasteTitle')}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              endPreview();
              setPasteMode(null);
            }
          }}
          className="flex flex-col gap-2 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-2.5"
        >
          <div
            role="radiogroup"
            aria-label={t('animate.reuse.timing')}
            className="flex flex-col gap-1"
          >
            {(['preserve', 'fit'] as const).map((mode) => (
              <label
                key={mode}
                className="flex items-start gap-2 text-[11.5px] text-[var(--calqo-text-2)]"
              >
                <input
                  type="radio"
                  name="paste-timing"
                  checked={pasteMode === mode}
                  onChange={() => setPasteMode(mode)}
                  className="mt-0.5 accent-[var(--calqo-accent)]"
                />
                <span>
                  <span className="text-[var(--calqo-text)]">
                    {t(`animate.reuse.modes.${mode}`)}
                  </span>
                  <span className="block text-[10.5px] text-[var(--calqo-text-3)]">
                    {t(`animate.reuse.modes.${mode}Hint`)}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <ul className="space-y-0.5">
            {pastePlan.entries.map((entry) => (
              <li
                key={entry.layerId}
                className={cn(
                  'flex items-center justify-between gap-2 text-[11px]',
                  entry.skipped
                    ? 'text-[var(--calqo-text-3)] line-through'
                    : 'text-[var(--calqo-text-2)]',
                )}
              >
                <span className="min-w-0 truncate">{entry.name}</span>
                <span className="shrink-0 text-[10.5px] text-[var(--calqo-text-3)]">
                  {entry.skipped
                    ? t('animate.reuse.skipped')
                    : entry.replaces
                      ? t('animate.reuse.replaces')
                      : t('animate.reuse.adds')}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={smallButton}
              onClick={() => {
                endPreview();
                setPasteMode(null);
              }}
            >
              {t('animate.stagger.cancel')}
            </button>
            <button
              type="button"
              disabled={pastePlan.animations.size === 0}
              onClick={() => {
                if (commit(pastePlan)) setPasteMode(null);
              }}
              className="rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--calqo-text-on-accent)] hover:brightness-110 disabled:opacity-40"
            >
              {t('animate.reuse.apply')}
            </button>
          </div>
        </div>
      )}

      {saving && source && (
        <form
          className="flex flex-col gap-2 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            savePreset();
          }}
        >
          <input
            autoFocus
            value={presetName}
            maxLength={80}
            placeholder={source.name}
            aria-label={t('animate.reuse.presetName')}
            onChange={(event) => setPresetName(event.target.value)}
            className="field px-2 py-1 text-[12px] text-[var(--calqo-text)]"
          />
          <label className="flex items-center gap-2 text-[11.5px] text-[var(--calqo-text-2)]">
            <input
              type="checkbox"
              checked={includeStagger}
              onChange={(event) => setIncludeStagger(event.target.checked)}
              className="accent-[var(--calqo-accent)]"
            />
            {t('animate.reuse.includeStagger', {
              interval: staggerSettings.interval,
              order: t(`animate.stagger.orders.${staggerSettings.order}`),
            })}
          </label>
          <p className="text-[10.5px] text-[var(--calqo-text-3)]">
            {t('animate.reuse.privacy')}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={smallButton}
              onClick={() => setSaving(false)}
            >
              {t('animate.stagger.cancel')}
            </button>
            <button
              type="submit"
              className="rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--calqo-text-on-accent)] hover:brightness-110"
            >
              {t('animate.reuse.save')}
            </button>
          </div>
        </form>
      )}

      {presets.length > 0 && (
        <ul
          className="flex flex-col gap-0.5"
          aria-label={t('animate.reuse.presets')}
        >
          {presets.map((preset) => (
            <li key={preset.id} className="group flex items-center gap-1">
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => applyPreset(preset.id)}
                onMouseEnter={() => previewPreset(preset.id)}
                onFocus={() => previewPreset(preset.id)}
                onMouseLeave={endPreview}
                onBlur={endPreview}
                title={t('animate.reuse.applyPreset')}
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[var(--calqo-radius-sm)] px-2 py-1 text-left text-[11.5px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-50"
              >
                <Play size={11} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{preset.name}</span>
                {preset.stagger && (
                  <span className="shrink-0 text-[10px] text-[var(--calqo-text-3)]">
                    {t('animate.reuse.staggerBadge', {
                      interval: preset.stagger.interval,
                    })}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-label={t('animate.reuse.deletePreset', {
                  name: preset.name,
                })}
                onClick={() => removePreset(preset.id)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-3)] opacity-0 hover:bg-[var(--calqo-hover)] focus:opacity-100 group-hover:opacity-100"
              >
                <Trash2 size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
