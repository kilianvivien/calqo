import { GlassSlider } from '@/components/glass';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronLeft,
  ChevronRight,
  PanelBottomClose,
  PanelBottomOpen,
  Pause,
  Play,
  Infinity as Endless,
  Repeat,
  SkipBack,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { findLayerInArtboard, flattenLayers } from '@/editor/utils/layers';
import { isEditableMotion } from '@/editor/animation/keyframes';
import { isEditableKeyboardTarget } from '@/app/keyboardGuards';
import { useTimelineStore } from '@/lib/state/timelineStore';
import { seamLoopRange, stepFrame } from '@/editor/animation/timeline';
import { TimingOverview } from './TimingOverview';
import { KeyframeLane } from './KeyframeLane';
import { ExpandedTimeline } from './ExpandedTimeline';
import { LoopPanel } from './LoopPanel';

/** Thin bottom transport for Animate mode (§6.1): play/pause, jump-to-start,
 * scrubber, current/total time, and read-only per-layer timing bars. Mounted
 * only in Animate mode on the desktop shell. */
export function AnimationTransport() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const status = useAnimationPlaybackStore((s) => s.status);
  const timeMs = useAnimationPlaybackStore((s) => s.timeMs);
  const durationMs = useAnimationPlaybackStore((s) => s.durationMs);
  const play = useAnimationPlaybackStore((s) => s.play);
  const pause = useAnimationPlaybackStore((s) => s.pause);
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const stopAndReset = useAnimationPlaybackStore((s) => s.stopAndReset);
  const selectedIds = useSelectionStore((s) => s.selectedLayerIds);
  const loopRange = useAnimationPlaybackStore((s) => s.loopRange);
  const seamCheck = useAnimationPlaybackStore((s) => s.seamCheck);
  const setLoopRange = useAnimationPlaybackStore((s) => s.setLoopRange);
  const expanded = useTimelineStore((s) => s.expanded);
  const setExpanded = useTimelineStore((s) => s.setExpanded);
  const setDockHeight = useTimelineStore((s) => s.setDockHeight);
  const visible = !!project && !!artboard;
  const dockRef = useRef<HTMLDivElement>(null);
  const [looping, setLooping] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = dockRef.current;
    if (!node || typeof ResizeObserver === 'undefined') {
      setDockHeight(0);
      return undefined;
    }
    const observer = new ResizeObserver(() => setDockHeight(node.offsetHeight));
    observer.observe(node);
    setDockHeight(node.offsetHeight);
    return () => {
      observer.disconnect();
      setDockHeight(0);
    };
  }, [setDockHeight, visible]);

  const hasAnimation =
    !!artboard &&
    (!!artboard.camera ||
      flattenLayers(artboard.layers).some((l) => l.animation !== undefined));

  const playing = status === 'playing';
  const toggle = () => {
    if (!hasAnimation) return;
    if (playing) pause();
    else play();
  };

  // Space toggles play/pause when focus is not in an editable control and no
  // modal is open (§9). Frame/time ticks are not announced.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (isEditableKeyboardTarget(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAnimation, playing]);

  if (!project || !artboard) return null;

  const selectedLayer =
    selectedIds.length === 1
      ? findLayerInArtboard(artboard, selectedIds[0])
      : null;
  const keyframeLayer =
    selectedLayer && isEditableMotion(selectedLayer.animation, durationMs)
      ? selectedLayer
      : null;

  const fps = project.clipSettings?.fps ?? 30;
  const step = (frames: number) => {
    pause();
    seek(stepFrame(timeMs, fps, frames, durationMs));
  };
  /** Mark the loop range from the playhead: the first press sets its start,
   * the second its end; a third press (or the clear button) removes it. */
  const markLoop = () => {
    const now = Math.round(Math.min(timeMs, durationMs));
    if (!loopRange || seamCheck) {
      setLoopRange({ start: now, end: durationMs });
    } else if (now > loopRange.start) {
      setLoopRange({ start: loopRange.start, end: now });
    } else {
      setLoopRange({ start: now, end: loopRange.end > now ? loopRange.end : durationMs });
    }
  };
  const toggleSeam = () => {
    if (seamCheck) {
      setLoopRange(null);
      return;
    }
    const range = seamLoopRange(durationMs);
    setLoopRange(range, true);
    seek(range.start);
    if (hasAnimation) play();
  };
  const smallButton =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-40';

  const totalSecs = (durationMs / 1000).toFixed(1);
  const currentSecs = (Math.min(timeMs, durationMs) / 1000).toFixed(1);

  return (
    <div
      ref={dockRef}
      className={cn(
        'pointer-events-auto absolute inset-x-0 bottom-0 z-10 flex flex-col gap-2 border-t border-[var(--calqo-divider)] px-4 py-2.5 backdrop-blur',
        // Expanded, the canvas is laid out above the dock, so it reads as a
        // solid panel rather than glass over the artboard.
        expanded ? 'bg-[var(--calqo-glass-strong)]' : 'bg-[var(--calqo-glass)]',
      )}
      role="group"
      aria-label={t('animate.transport.timingTitle')}
    >
      {looping && hasAnimation && (
        <LoopPanel
          key={artboard.id}
          project={project}
          artboard={artboard}
          onClose={() => setLooping(false)}
        />
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={t('animate.transport.restart')}
          disabled={!hasAnimation}
          onClick={stopAndReset}
          className="flex h-7 w-7 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-40"
        >
          <SkipBack size={15} />
        </button>
        <button
          type="button"
          aria-label={t('animate.transport.prevFrame')}
          title={t('animate.transport.prevFrame')}
          disabled={!hasAnimation}
          onClick={() => step(-1)}
          className={cn(smallButton, 'hidden sm:flex')}
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          aria-label={playing ? t('animate.transport.pause') : t('animate.transport.play')}
          aria-pressed={playing}
          disabled={!hasAnimation}
          onClick={toggle}
          className={cn(
            'flex h-7 w-7 items-center justify-center rounded-full transition-colors disabled:opacity-40',
            'bg-[var(--calqo-accent)] text-[var(--calqo-text-on-accent)] hover:brightness-110',
          )}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button
          type="button"
          aria-label={t('animate.transport.nextFrame')}
          title={t('animate.transport.nextFrame')}
          disabled={!hasAnimation}
          onClick={() => step(1)}
          className={cn(smallButton, 'hidden sm:flex')}
        >
          <ChevronRight size={15} />
        </button>

        {!expanded && (
          <GlassSlider
            aria-label={t('animate.transport.scrub')}
            min={0}
            max={Math.max(1, durationMs)}
            step={10}
            value={Math.min(timeMs, durationMs)}
            disabled={!hasAnimation}
            onPointerDown={() => pause()}
            onChange={(e) => seek(Number(e.target.value))}
            className="min-w-0 flex-1 accent-[var(--calqo-accent)] disabled:opacity-40"
          />
        )}

        <span className="shrink-0 tabular-nums text-[11.5px] text-[var(--calqo-text-2)]">
          {t('animate.transport.time', { current: currentSecs, total: totalSecs })}
        </span>

        {/* Expanded, the ruler scrubs: the timeline's own controls take the
            scrubber's place instead of adding a second toolbar row. */}
        {expanded && (
          <div
            ref={setToolbarSlot}
            className="flex min-w-0 flex-1 items-center gap-1.5"
          />
        )}

        <div className="hidden items-center gap-0.5 md:flex">
          <button
            type="button"
            onClick={markLoop}
            disabled={!hasAnimation}
            aria-pressed={!!loopRange && !seamCheck}
            title={t('animate.loop.markHint')}
            className={cn(
              'h-7 shrink-0 rounded-[var(--calqo-radius-sm)] px-2 text-[11px] font-medium tabular-nums text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] disabled:opacity-40',
              loopRange && !seamCheck && 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]',
            )}
          >
            {loopRange && !seamCheck
              ? t('animate.loop.range', {
                  start: (loopRange.start / 1000).toFixed(2),
                  end: (loopRange.end / 1000).toFixed(2),
                })
              : t('animate.loop.mark')}
          </button>
          {loopRange && !seamCheck && (
            <button
              type="button"
              onClick={() => setLoopRange(null)}
              className="h-7 shrink-0 rounded-[var(--calqo-radius-sm)] px-1.5 text-[11px] text-[var(--calqo-text-3)] hover:bg-[var(--calqo-hover)]"
            >
              {t('animate.loop.clear')}
            </button>
          )}
          <button
            type="button"
            onClick={toggleSeam}
            disabled={!hasAnimation}
            aria-pressed={seamCheck}
            aria-label={t('animate.loop.seam')}
            title={t('animate.loop.seamHint')}
            className={cn(
              smallButton,
              seamCheck && 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]',
            )}
          >
            <Repeat size={14} />
          </button>
          <button
            type="button"
            onClick={() => setLooping((open) => !open)}
            disabled={!hasAnimation}
            aria-expanded={looping}
            aria-label={t('animate.loop.perfect')}
            title={t('animate.loop.perfectHint')}
            className={cn(
              smallButton,
              (looping || project.clipSettings?.loopFade) &&
                'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]',
            )}
          >
            <Endless size={15} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-pressed={expanded}
          aria-label={expanded ? t('animate.timeline.collapse') : t('animate.timeline.expand')}
          title={expanded ? t('animate.timeline.collapse') : t('animate.timeline.expand')}
          className={cn(smallButton, 'hidden md:flex')}
        >
          {expanded ? <PanelBottomClose size={15} /> : <PanelBottomOpen size={15} />}
        </button>
      </div>

      {expanded ? (
        <ExpandedTimeline
          project={project}
          artboard={artboard}
          toolbarSlot={toolbarSlot}
        />
      ) : hasAnimation ? (
        <>
          {keyframeLayer && (
            <KeyframeLane
              projectId={project.id}
              layer={keyframeLayer}
              durationMs={durationMs}
              timeMs={timeMs}
              onSeek={seek}
            />
          )}
          <TimingOverview artboard={artboard} />
        </>
      ) : (
        <p className="text-[11px] text-[var(--calqo-text-3)]">
          {t('animate.transport.empty')}
        </p>
      )}
    </div>
  );
}
