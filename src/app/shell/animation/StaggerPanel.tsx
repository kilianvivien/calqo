import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, X } from 'lucide-react';
import type { CalqoArtboard, CalqoProject, LayerAnimation } from '@/lib/schema';
import { cn } from '@/lib/utils/cn';
import { useUiStore } from '@/lib/state/uiStore';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { useTimelineStore } from '@/lib/state/timelineStore';
import { applyLayerAnimations } from '@/editor/commands/projectCommands';
import {
  STAGGER_ORDERS,
  planStagger,
  type StaggerOrder,
} from '@/editor/animation/timeline';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

/**
 * Stagger the selected layers' starts (roadmap 1.2, Phase 1 §1). The plan is
 * previewed live on the canvas through the transient preview channel, flags
 * any layer that would no longer fit the scene, and applies as one undo step.
 */
export function StaggerPanel({
  project,
  artboard,
  layerIds,
  onClose,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  layerIds: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const setToast = useUiStore((s) => s.setToast);
  const settings = useTimelineStore((s) => s.stagger);
  const setSettings = useTimelineStore((s) => s.setStagger);
  const setPreviewAnimations = useAnimationPlaybackStore(
    (s) => s.setPreviewAnimations,
  );
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const play = useAnimationPlaybackStore((s) => s.play);
  const pause = useAnimationPlaybackStore((s) => s.pause);

  const plan = useMemo(
    () => planStagger(artboard, layerIds, settings),
    [artboard, layerIds, settings],
  );

  // Live preview: replay the scene with the planned timing.
  useEffect(() => {
    const preview: Record<string, LayerAnimation> = {};
    for (const [id, animation] of plan.animations) preview[id] = animation;
    setPreviewAnimations(preview);
    seek(0);
    if (!prefersReducedMotion()) play();
  }, [plan, setPreviewAnimations, seek, play]);

  useEffect(() => () => setPreviewAnimations(null), [setPreviewAnimations]);

  const apply = () => {
    if (plan.overflow) return;
    const result = applyLayerAnimations(project.id, plan.animations);
    if (!result.ok) {
      setToast(t(`animate.errors.${result.code}`));
      return;
    }
    pause();
    setPreviewAnimations(null);
    onClose();
  };

  const nameOf = (id: string) =>
    plan.entries.find((entry) => entry.layerId === id)?.name ?? id;

  return (
    <section
      role="dialog"
      aria-label={t('animate.stagger.title')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      className="glass glass-strong calqo-scroll absolute bottom-full right-4 z-20 mb-2 flex max-h-[60vh] w-[300px] max-w-[calc(100vw-32px)] flex-col gap-2 overflow-y-auto rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-3 shadow-[0_12px_40px_rgba(0,0,0,0.28)]"
    >
      <header className="flex items-center justify-between">
        <h3 className="text-[12px] font-semibold text-[var(--calqo-text)]">
          {t('animate.stagger.title')}
        </h3>
        <button
          type="button"
          aria-label={t('animate.stagger.cancel')}
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-3)] hover:bg-[var(--calqo-hover)]"
        >
          <X size={13} />
        </button>
      </header>
      <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--calqo-text-2)]">
        <span>{t('animate.stagger.order')}</span>
        <select
          value={settings.order}
          onChange={(e) =>
            setSettings({ ...settings, order: e.target.value as StaggerOrder })
          }
          className="rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 py-1 text-[11.5px] text-[var(--calqo-text)]"
        >
          {STAGGER_ORDERS.map((order) => (
            <option key={order} value={order}>
              {t(`animate.stagger.orders.${order}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--calqo-text-2)]">
        <span>{t('animate.stagger.interval')}</span>
        <span className="flex items-center gap-1">
          <input
            type="number"
            min={0}
            max={10000}
            step={10}
            value={settings.interval}
            onChange={(e) =>
              setSettings({
                ...settings,
                interval: Math.max(
                  0,
                  Math.min(10000, Number(e.target.value) || 0),
                ),
              })
            }
            className="w-20 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 py-1 text-right text-[11.5px] tabular-nums text-[var(--calqo-text)]"
          />
          <span className="text-[var(--calqo-text-3)]">ms</span>
        </span>
      </label>

      <ol className="calqo-scroll max-h-32 space-y-0.5 overflow-y-auto">
        {plan.entries.map((entry) => (
          <li
            key={entry.layerId}
            className={cn(
              'flex items-center justify-between gap-2 text-[11px] tabular-nums',
              entry.overflow
                ? 'text-[var(--calqo-danger,#d33)]'
                : 'text-[var(--calqo-text-2)]',
            )}
          >
            <span className="min-w-0 truncate">{entry.name}</span>
            <span className="shrink-0">
              {(entry.from / 1000).toFixed(2)}s → {(entry.to / 1000).toFixed(2)}
              s
            </span>
          </li>
        ))}
      </ol>
      {plan.skipped.length > 0 && (
        <p className="text-[10.5px] text-[var(--calqo-text-3)]">
          {t('animate.stagger.skipped', {
            count: plan.skipped.length,
            names: plan.skipped.map(nameOf).join(', '),
          })}
        </p>
      )}
      {plan.overflow && (
        <p
          role="alert"
          className="flex items-start gap-1.5 text-[11px] text-[var(--calqo-text)]"
        >
          <AlertTriangle
            size={13}
            className="mt-px shrink-0 text-[var(--calqo-accent)]"
          />
          {t('animate.stagger.overflow')}
        </p>
      )}
      <footer className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-[var(--calqo-radius-sm)] px-2.5 py-1 text-[11.5px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]"
        >
          {t('animate.stagger.cancel')}
        </button>
        <button
          type="button"
          disabled={plan.overflow || plan.entries.length < 2}
          onClick={apply}
          className="rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--calqo-text-on-accent)] hover:brightness-110 disabled:opacity-40"
        >
          {t('animate.stagger.apply')}
        </button>
      </footer>
    </section>
  );
}
