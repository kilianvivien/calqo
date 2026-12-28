import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  GlassButton,
  GlassSegmentedControl,
  GlassSlider,
} from '@/components/glass';
import {
  LOOP_FADE,
  type CalqoArtboard,
  type CalqoProject,
  type LayerAnimation,
} from '@/lib/schema';
import { planLoop } from '@/editor/animation/loopMotion';
import { seamLoopRange } from '@/editor/animation/timeline';
import { closeLoop, setLoopFade } from '@/editor/commands/loopCommands';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { useReducedMotion } from '@/lib/utils/reducedMotion';

type Way = 'motion' | 'fade';

/** Make a clip repeat without a jump. Each way plays on the board, around the
 * point where the clip starts again, before it changes anything. */
export function LoopPanel({
  project,
  artboard,
  onClose,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const reduced = useReducedMotion();
  const saved = project.clipSettings?.loopFade;
  const [plan] = useState(() => planLoop(artboard));
  const changes = plan.names.length + (plan.camera ? 1 : 0);
  const [way, setWay] = useState<Way>(saved || !changes ? 'fade' : 'motion');
  const [fade, setFade] = useState<number>(saved ?? LOOP_FADE.usual);
  const duration = artboard.timing?.duration ?? 5000;
  const range = useMemo(() => seamLoopRange(duration), [duration]);
  const { setPreviewAnimations, setLoopRange, seek, play, pause } =
    useAnimationPlaybackStore.getState();

  useEffect(() => {
    if (way === 'motion') {
      const animations: Record<string, LayerAnimation> = {};
      for (const [id, animation] of plan.animations) animations[id] = animation;
      setPreviewAnimations(animations, { camera: plan.camera, loopFade: null });
    } else setPreviewAnimations({}, { loopFade: fade });
  }, [way, fade, plan, setPreviewAnimations]);

  useEffect(() => {
    setLoopRange(range, true);
    seek(range.start);
    if (reduced) pause();
    else play();
    return () => {
      pause();
      setLoopRange(null);
      setPreviewAnimations(null);
    };
  }, [range, reduced, setLoopRange, seek, play, pause, setPreviewAnimations]);

  const apply = () => {
    if (way === 'fade') setLoopFade(project.id, fade);
    else closeLoop(project.id, artboard.id);
    onClose();
  };

  return (
    <section
      role="dialog"
      aria-label={t('animate.loop.perfect')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      className="pop-in glass glass-strong absolute bottom-full right-4 z-20 mb-2 flex w-[300px] max-w-[calc(100vw-32px)] origin-bottom-right flex-col gap-2.5 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-3 text-[11.5px] text-[var(--calqo-text-2)] shadow-[0_12px_40px_rgba(0,0,0,0.28)]"
    >
      <header className="flex items-center justify-between">
        <h3 className="text-[12px] font-semibold text-[var(--calqo-text)]">
          {t('animate.loop.perfect')}
        </h3>
        <button
          type="button"
          aria-label={t('animate.loop.close')}
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-3)] hover:bg-[var(--calqo-hover)]"
        >
          <X size={13} />
        </button>
      </header>
      <GlassSegmentedControl
        ariaLabel={t('animate.loop.way')}
        value={way}
        onChange={(value) => setWay(value as Way)}
        options={[
          { value: 'motion', label: t('animate.loop.motion') },
          { value: 'fade', label: t('animate.loop.fade') },
        ]}
      />
      {way === 'motion' ? (
        <p>
          {changes
            ? t('animate.loop.motionChanges', {
                names: [
                  ...plan.names,
                  ...(plan.camera ? [t('animate.loop.camera')] : []),
                ].join(', '),
              })
            : t('animate.loop.motionNone')}
        </p>
      ) : (
        <>
          <label className="flex items-center gap-2">
            <span className="shrink-0">{t('animate.loop.length')}</span>
            <GlassSlider
              aria-label={t('animate.loop.length')}
              min={LOOP_FADE.min}
              max={Math.min(LOOP_FADE.max, duration / 2)}
              step={50}
              value={fade}
              onChange={(event) => setFade(Number(event.target.value))}
              className="min-w-0 flex-1 accent-[var(--calqo-accent)]"
            />
            <span className="shrink-0 tabular-nums">
              {t('animate.inspector.seconds', {
                value: (fade / 1000).toFixed(2),
              })}
            </span>
          </label>
          <p>{t('animate.loop.fadeHint')}</p>
        </>
      )}
      <footer className="flex justify-end gap-2">
        {saved !== undefined && (
          <GlassButton
            variant="ghost"
            className="h-7 px-2.5 text-[11.5px]"
            onClick={() => {
              setLoopFade(project.id, null);
              onClose();
            }}
          >
            {t('animate.loop.noFade')}
          </GlassButton>
        )}
        <GlassButton
          variant="primary"
          className="h-7 px-2.5 text-[11.5px]"
          disabled={way === 'motion' && !changes}
          onClick={apply}
        >
          {t('animate.loop.apply')}
        </GlassButton>
      </footer>
    </section>
  );
}
