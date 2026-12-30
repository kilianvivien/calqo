import { create } from 'zustand';
import type { Camera, LayerAnimation, PresetInstance } from '@/lib/schema';
import type { PresetSlot } from '@/editor/animation/presets';
import type { LoopRange } from '@/editor/animation/timeline';

/** Transport status for Animate-mode playback. */
export type PlaybackStatus = 'idle' | 'playing' | 'paused';

/** A transient hover/focus preview of a single slot preset, applied on top of
 * the committed animation without touching the document or history (§6.5). */
export interface PreviewPreset {
  layerId: string;
  slot: PresetSlot;
  instance: PresetInstance;
}

/**
 * Transient playback state for Animate mode. None of this is persisted or
 * enters undo history (docs/calqo-animation-extension-plan.md §6.2): transport
 * time, status, and the hover preview are UI-only. The RAF loop that drives
 * Konva wrapper nodes lives in `useAnimationPlayback`; it advances `timeMs`
 * here so the transport (scrubber + time label) can render.
 */
interface AnimationPlaybackState {
  /** Project/artboard the transport is bound to (identity for reset guards). */
  projectId: string | null;
  artboardId: string | null;
  status: PlaybackStatus;
  /** Current transport time in ms from scene start. */
  timeMs: number;
  /**
   * Bumped only when the playhead moves for a reason the renderer must react to
   * — a bind, a play, a scrub, a stop — and never by `reportTime`. The playback
   * effect keys on this instead of `timeMs`, so the ~20 Hz time reports it emits
   * while playing cannot re-enter (and restart) the loop that produced them.
   */
  seekEpoch: number;
  /** Scene duration in ms (mirrored for the scrubber range). */
  durationMs: number;
  /** Active hover/focus preview, or null. */
  preview: PreviewPreset | null;
  /** Whole-animation replacements previewed before applying (stagger, pasted
   * motion, saved presets). Never enters the document or history. */
  previewAnimations: Record<string, LayerAnimation | null> | null;
  /** What a preview changes besides layers: the camera, and the fade into the
   * first frame (null for none). */
  previewScene: { camera?: Camera; loopFade?: number | null } | null;
  /** Live-preview loop range; null loops the whole scene. Exports ignore it. */
  loopRange: LoopRange | null;
  /** True while the loop range is the seam check across the scene boundary. */
  seamCheck: boolean;

  /** Bind the transport to an artboard, resetting time when it changes. */
  bind: (projectId: string, artboardId: string, durationMs: number) => void;
  play: () => void;
  pause: () => void;
  /** Move the playhead; keeps the current status (paused stays paused). */
  seek: (timeMs: number) => void;
  /** Internal: the RAF loop reports the advanced time. */
  reportTime: (timeMs: number) => void;
  /** Stop playback and rewind to 0 — used on any edit / context switch. */
  stopAndReset: () => void;
  setPreview: (preview: PreviewPreset | null) => void;
  setPreviewAnimations: (
    animations: Record<string, LayerAnimation | null> | null,
    scene?: AnimationPlaybackState['previewScene'],
  ) => void;
  setLoopRange: (range: LoopRange | null, seamCheck?: boolean) => void;
}

export const useAnimationPlaybackStore = create<AnimationPlaybackState>(
  (set, get) => ({
    projectId: null,
    artboardId: null,
    status: 'idle',
    timeMs: 0,
    seekEpoch: 0,
    durationMs: 0,
    preview: null,
    previewAnimations: null,
    previewScene: null,
    loopRange: null,
    seamCheck: false,

    bind: (projectId, artboardId, durationMs) => {
      const s = get();
      const changed =
        s.projectId !== projectId || s.artboardId !== artboardId;
      set({
        projectId,
        artboardId,
        durationMs,
        // A context switch always stops and rewinds; a duration change keeps
        // the playhead but clamps it into range.
        status: changed ? 'idle' : s.status,
        timeMs: changed ? 0 : Math.min(s.timeMs, durationMs),
        seekEpoch: s.seekEpoch + 1,
        preview: changed ? null : s.preview,
        previewAnimations: changed ? null : s.previewAnimations,
        previewScene: changed ? null : s.previewScene,
        // A loop range belongs to one scene; a context switch or a shorter
        // scene that no longer contains it drops it.
        loopRange:
          changed ||
          (s.loopRange &&
            (s.loopRange.start > durationMs || s.loopRange.end > durationMs))
            ? null
            : s.loopRange,
        seamCheck: changed ? false : s.seamCheck,
      });
    },

    play: () => {
      const { durationMs, timeMs, seekEpoch } = get();
      // Restart from the top when the playhead already sits at the end.
      set({
        status: 'playing',
        timeMs: timeMs >= durationMs ? 0 : timeMs,
        seekEpoch: seekEpoch + 1,
      });
    },

    pause: () => {
      if (get().status === 'playing') set({ status: 'paused' });
    },

    seek: (timeMs) => {
      const { durationMs, status, seekEpoch } = get();
      const clamped = Math.max(0, Math.min(timeMs, durationMs));
      set({
        timeMs: clamped,
        seekEpoch: seekEpoch + 1,
        status: status === 'idle' ? 'paused' : status,
      });
    },

    reportTime: (timeMs) => set({ timeMs }),

    stopAndReset: () => {
      const { status, timeMs, preview, previewAnimations, seekEpoch } = get();
      if (
        status === 'idle' &&
        timeMs === 0 &&
        preview === null &&
        previewAnimations === null
      )
        return;
      set({
        status: 'idle',
        timeMs: 0,
        seekEpoch: seekEpoch + 1,
        preview: null,
        previewAnimations: null,
        previewScene: null,
      });
    },

    setPreview: (preview) => set({ preview }),

    setPreviewAnimations: (previewAnimations, previewScene = null) =>
      set({ previewAnimations, previewScene, seekEpoch: get().seekEpoch + 1 }),

    setLoopRange: (loopRange, seamCheck = false) =>
      set({ loopRange, seamCheck: loopRange ? seamCheck : false }),
  }),
);

export const animationPlaybackStore = useAnimationPlaybackStore;
