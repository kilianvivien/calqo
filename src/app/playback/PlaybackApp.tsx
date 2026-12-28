import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Maximize, Pause, Play } from 'lucide-react';
import { GlassSegmentedControl } from '@/components/glass';
import { resolveSequence } from '@/editor/animation/sceneSequence';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';
import { MotionThumbnail } from '@/editor/canvas/MotionThumbnail';
import { flattenLayers } from '@/editor/utils/layers';
import { appWindow } from '@/lib/adapters';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { cn } from '@/lib/utils/cn';
import { prefersReducedMotion } from '@/lib/utils/reducedMotion';
import { ClipView } from './ClipView';
import { PlaybackClock } from './playbackClock';
import { PLAYBACK_CHANNEL, type PlaybackMessage } from './playbackLink';

/** The controls and the pointer go away after this. */
const IDLE_MS = 2_500;
/** Ask again while the editor is reloading, or was not ready. */
const ASK_MS = 1_000;

/** The design alone on black, for a second display. */
export function PlaybackApp({ source: opener }: { source: string }) {
  const { t } = useTranslation('editor');
  const [scene, setScene] = useState<{
    project: CalqoProject;
    board: CalqoArtboard;
  } | null>(null);
  const [clock] = useState(() => new PlaybackClock());
  const [playing, setPlaying] = useState(true);
  const [wholeClip, setWholeClip] = useState(false);
  const [active, setActive] = useState(true);
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  const idle = useRef(0);

  useEffect(() => {
    const channel = new BroadcastChannel(PLAYBACK_CHANNEL);
    let source = opener;
    let answered = false;
    const boards = new Map<string, CalqoArtboard>();
    const hello = () => {
      if (!answered)
        channel.postMessage({
          source,
          type: 'hello',
        } satisfies PlaybackMessage);
    };
    channel.onmessage = ({ data }: MessageEvent<PlaybackMessage>) => {
      if (data.type === 'follow') {
        source = data.source;
        answered = false;
        return hello();
      }
      if (data.source !== source) return;
      if (data.type === 'bye') {
        answered = false;
        return;
      }
      if (data.type === 'clock') return clock.follow(data.clock);
      if (data.type === 'empty') {
        answered = true;
        setScene(null);
      }
      if (data.type !== 'scene') return;
      answered = true;
      for (const board of data.boards) boards.set(board.id, board);
      const artboards = data.order.flatMap((id) => boards.get(id) ?? []);
      for (const id of boards.keys())
        if (!data.order.includes(id)) boards.delete(id);
      const board = boards.get(data.boardId);
      if (board) setScene({ project: { ...data.project, artboards }, board });
    };
    hello();
    const asking = window.setInterval(hello, ASK_MS);
    const leave = () =>
      channel.postMessage({ source, type: 'closed' } satisfies PlaybackMessage);
    window.addEventListener('pagehide', leave);
    return () => {
      window.clearInterval(asking);
      window.removeEventListener('pagehide', leave);
      leave();
      channel.close();
    };
  }, [opener, clock]);

  useEffect(() => {
    const measure = () => setSize({ w: innerWidth, h: innerHeight });
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const wake = useCallback(() => {
    setActive(true);
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(() => setActive(false), IDLE_MS);
  }, []);
  useEffect(() => {
    wake();
    return () => window.clearTimeout(idle.current);
  }, [wake]);

  const sequence = scene && resolveSequence(scene.project);
  const clip = wholeClip && !!sequence;
  const length = clip
    ? sequence!.totalMs
    : (scene?.board.timing?.duration ?? 5000);
  const toggle = useCallback(() => {
    clock.toggle(length);
    setPlaying(clock.playing);
  }, [clock, length]);

  // Nothing moves by itself with Reduce Motion.
  useEffect(() => {
    if (!prefersReducedMotion() || !clock.playing) return;
    clock.toggle(1);
    setPlaying(false);
  }, [clock]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      wake();
      const onControl = (event.target as Element).closest?.('button');
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === ' ' && !onControl) {
        event.preventDefault();
        toggle();
      }
      if (event.key.toLowerCase() === 'f') void appWindow.toggleFullscreen();
      // The browser uses Escape itself to leave the full screen.
      if (event.key === 'Escape' && !document.fullscreenElement)
        void appWindow.close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggle, wake]);

  const name = scene?.project.name;
  useEffect(() => {
    void appWindow
      .setTitle(
        name ? t('playback.windowTitle', { name }) : t('playback.title'),
      )
      .catch(() => undefined);
  }, [name, t]);

  const moves =
    !!scene &&
    (!!scene.board.camera ||
      flattenLayers(scene.board.layers).some((layer) => layer.animation));
  const time = useCallback(() => clock.board(length), [clock, length]);
  const button =
    'grid size-8 place-items-center rounded-full text-white hover:bg-white/20';

  return (
    <main
      data-tauri-drag-region
      onPointerMove={wake}
      onDoubleClick={() => void appWindow.toggleFullscreen()}
      className={cn(
        'fixed inset-0 grid place-items-center overflow-hidden bg-black text-white',
        !active && 'cursor-none',
      )}
    >
      {scene ? (
        <div
          role="img"
          aria-label={scene.board.name}
          className="pointer-events-none"
        >
          {clip ? (
            <ClipView
              project={scene.project}
              maxWidth={size.w}
              maxHeight={size.h}
              time={() => clock.own(sequence!.totalMs)}
            />
          ) : moves ? (
            <MotionThumbnail
              project={scene.project}
              artboard={scene.board}
              maxWidth={size.w}
              maxHeight={size.h}
              clock={time}
            />
          ) : (
            <ArtboardThumbnail
              project={scene.project}
              artboard={scene.board}
              maxWidth={size.w}
              maxHeight={size.h}
            />
          )}
        </div>
      ) : (
        <p className="text-[13px] text-white/70">{t('playback.empty')}</p>
      )}
      <div
        role="toolbar"
        aria-label={t('playback.title')}
        onDoubleClick={(event) => event.stopPropagation()}
        className={cn(
          'absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 p-1 backdrop-blur-md transition-opacity duration-300 focus-within:opacity-100',
          !active && 'opacity-0',
        )}
      >
        {(moves || clip) && (
          <button
            type="button"
            className={button}
            aria-label={
              playing
                ? t('animate.transport.pause')
                : t('animate.transport.play')
            }
            onClick={toggle}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
        )}
        {sequence && (
          <GlassSegmentedControl
            showLabels
            ariaLabel={t('playback.show')}
            value={clip ? 'clip' : 'board'}
            onChange={(next) => {
              setWholeClip(next === 'clip');
              clock.restart();
            }}
            options={[
              { value: 'board', label: t('playback.board') },
              { value: 'clip', label: t('playback.clip') },
            ]}
          />
        )}
        <button
          type="button"
          className={button}
          aria-label={t('playback.fullscreen')}
          title={t('playback.fullscreen')}
          onClick={() => void appWindow.toggleFullscreen()}
        >
          <Maximize size={15} />
        </button>
      </div>
    </main>
  );
}
