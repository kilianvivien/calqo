import { playbackTime } from '@/editor/animation/timeline';
import type { EditorClock } from './playbackLink';

/** The time shown by the playback window: the editor's while someone plays or
 * scrubs there, and a loop of its own otherwise. */
export class PlaybackClock {
  private editor: EditorClock = { status: 'idle', timeMs: 0, loop: null };
  private editorAt = 0;
  /** When the own loop started, or where it stands still. */
  private start: number;
  private still: number | null = null;

  constructor(private now: () => number = () => performance.now()) {
    this.start = now();
  }

  follow(clock: EditorClock): void {
    // Going back to its own loop starts at the beginning.
    if (clock.status === 'idle' && this.editor.status !== 'idle')
      this.restart();
    this.editor = clock;
    this.editorAt = this.now();
  }

  restart(): void {
    this.start = this.now();
    if (this.still !== null) this.still = 0;
  }

  get playing(): boolean {
    return this.still === null;
  }

  /** Stops or goes on with the own loop. */
  toggle(durationMs: number): void {
    if (this.still === null) this.still = this.own(durationMs);
    else {
      this.start = this.now() - this.still;
      this.still = null;
    }
  }

  /** The loop of this window alone, for the whole clip. */
  own(durationMs: number): number {
    return this.still ?? (this.now() - this.start) % Math.max(1, durationMs);
  }

  board(durationMs: number): number {
    const { status, timeMs, loop } = this.editor;
    if (status === 'paused') return timeMs;
    if (status === 'playing')
      return playbackTime(timeMs, this.now() - this.editorAt, durationMs, loop);
    return this.own(durationMs);
  }
}
