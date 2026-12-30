import { appWindow } from '@/lib/adapters';
import { windowId } from '@/lib/platform/windowSession';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import type { LoopRange } from '@/editor/animation/timeline';

/**
 * What the editor tells the playback window (1.4). The playback window shows
 * the design alone, for a second display. It follows every edit and the
 * playhead, and never changes the project.
 */

/** The playhead of the editor. While it is idle, the playback window loops by
 * itself. */
export interface EditorClock {
  status: 'idle' | 'playing' | 'paused';
  timeMs: number;
  loop: LoopRange | null;
}

export type PlaybackMessage = {
  /** The editor window that is shown, whoever sends the message. */
  source: string;
} & (
  | { type: 'hello' }
  | { type: 'closed' }
  | { type: 'follow' }
  | { type: 'bye' }
  | { type: 'empty' }
  | {
      type: 'scene';
      /** Without its artboards: `order` lists them, and `boards` has those that
       * changed since the last message. */
      project: CalqoProject;
      order: string[];
      boards: CalqoArtboard[];
      boardId: string;
    }
  | { type: 'clock'; clock: EditorClock }
);

export const PLAYBACK_CHANNEL = 'calqo-playback';

/** Sliders and drags change the project many times a second. */
const SCENE_MS = 80;

export function installPlaybackLink(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(PLAYBACK_CHANNEL);
  const source = windowId();
  let sent = new Map<string, CalqoArtboard>();
  let unsubscribe: (() => void)[] = [];
  let timer = 0;

  const send = (message: PlaybackMessage) => channel.postMessage(message);

  const sendScene = () => {
    timer = 0;
    const id = workspaceStore.getState().activeProjectId;
    const project = id ? projectStore.getState().projects[id] : undefined;
    const board =
      project?.artboards.find(
        (item) => item.id === selectionStore.getState().activeArtboardId,
      ) ?? project?.artboards[0];
    if (!project || !board) return send({ source, type: 'empty' });
    const boards = project.artboards.filter((b) => sent.get(b.id) !== b);
    sent = new Map(project.artboards.map((b) => [b.id, b]));
    send({
      source,
      type: 'scene',
      project: { ...project, artboards: [] },
      order: project.artboards.map((b) => b.id),
      boards,
      boardId: board.id,
    });
  };
  const sendClock = () => {
    const { status, timeMs, loopRange } = animationPlaybackStore.getState();
    send({ source, type: 'clock', clock: { status, timeMs, loop: loopRange } });
  };
  const schedule = () => {
    timer ||= window.setTimeout(sendScene, SCENE_MS);
  };
  const stop = () => {
    window.clearTimeout(timer);
    timer = 0;
    unsubscribe.forEach((end) => end());
    unsubscribe = [];
  };
  const start = () => {
    stop();
    sent = new Map();
    sendScene();
    sendClock();
    unsubscribe = [
      projectStore.subscribe((state, previous) => {
        if (state.projects !== previous.projects) schedule();
      }),
      workspaceStore.subscribe((state, previous) => {
        if (state.activeProjectId !== previous.activeProjectId) schedule();
      }),
      selectionStore.subscribe((state, previous) => {
        if (state.activeArtboardId !== previous.activeArtboardId) schedule();
      }),
      // Not the time reports: the playback window has its own clock.
      animationPlaybackStore.subscribe((state, previous) => {
        if (
          state.status !== previous.status ||
          state.seekEpoch !== previous.seekEpoch ||
          state.loopRange !== previous.loopRange
        )
          sendClock();
      }),
    ];
  };
  channel.onmessage = ({ data }: MessageEvent<PlaybackMessage>) => {
    if (data.type === 'follow') stop();
    if (data.source !== source) return;
    if (data.type === 'hello') start();
    if (data.type === 'closed') stop();
  };
  const leave = () => {
    if (unsubscribe.length) send({ source, type: 'bye' });
  };
  window.addEventListener('pagehide', leave);
  return () => {
    leave();
    window.removeEventListener('pagehide', leave);
    stop();
    channel.close();
  };
}

/** Open the playback window, or turn the open one to this editor. */
export async function openPlayback(): Promise<boolean> {
  const source = windowId();
  if (!(await appWindow.openPlayback(source))) return false;
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(PLAYBACK_CHANNEL);
    channel.postMessage({ source, type: 'follow' } satisfies PlaybackMessage);
    channel.close();
  }
  return true;
}
