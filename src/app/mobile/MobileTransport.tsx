import { useTranslation } from 'react-i18next';
import { Pause, Play } from 'lucide-react';
import { GlassSlider } from '@/components/glass';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';

/** Play and scrub the animation. The full timeline stays on larger screens. */
export function MobileTransport({ canPlay }: { canPlay: boolean }) {
  const { t, i18n } = useTranslation('editor');
  const { status, timeMs, durationMs, play, pause, seek } =
    useAnimationPlaybackStore();
  const playing = status === 'playing';
  const seconds = (ms: number) =>
    (ms / 1000).toLocaleString(i18n.language, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  return (
    <div className="glass glass-strong absolute inset-x-2 bottom-2 flex items-center gap-3 rounded-full border border-[var(--calqo-divider)] py-1 pl-1 pr-4 shadow-[0_8px_24px_rgba(0,0,0,0.22)]">
      <button
        type="button"
        aria-label={t(
          playing ? 'animate.transport.pause' : 'animate.transport.play',
        )}
        disabled={!canPlay}
        onClick={playing ? pause : play}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--calqo-accent)] text-[var(--calqo-text-on-accent)] disabled:opacity-40"
      >
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <GlassSlider
        aria-label={t('animate.transport.scrub')}
        min={0}
        max={durationMs}
        step={10}
        disabled={!canPlay}
        value={Math.min(timeMs, durationMs)}
        onChange={(event) => {
          pause();
          seek(Number(event.target.value));
        }}
        className="min-w-0 flex-1"
      />
      <span className="shrink-0 text-[12px] tabular-nums text-[var(--calqo-text-2)]">
        {seconds(Math.min(timeMs, durationMs))} / {seconds(durationMs)}
      </span>
    </div>
  );
}
