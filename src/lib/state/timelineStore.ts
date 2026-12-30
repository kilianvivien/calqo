import { create } from 'zustand';
import type { LayerAnimation } from '@/lib/schema';
import type { StaggerSettings } from '@/editor/animation/timeline';

/** Default and bounds for the expanded timeline grid's preferred height (px).
 * The grid never grows past its rows, so this is a ceiling, not a size. */
export const TIMELINE_HEIGHT = { min: 70, default: 190, max: 490 } as const;
/** Zoom bounds in px per second of scene time. */
export const TIMELINE_ZOOM = { min: 20, max: 1200 } as const;

/** Motion copied from one layer, waiting to be pasted onto others. Holds only
 * the animation and the scene it was authored for — no ids or content. */
export interface MotionClipboard {
  animation: LayerAnimation;
  sceneDuration: number;
  artboard: { width: number; height: number };
  sourceName: string;
}

/**
 * Editor-local state for Animate mode's expanded timeline. Zoom, item
 * selection and layout are deliberately kept out of the project document and
 * undo history (roadmap 1.2, Phase 1 §1): they describe the view, not the clip.
 */
interface TimelineState {
  expanded: boolean;
  height: number;
  /** Measured height (px) of the whole transport, so the
   * canvas can sit above it instead of underneath. Transient. */
  dockHeight: number;
  /** px per second; null means zoom to fit the scene. */
  pxPerSecond: number | null;
  /** Selected timeline item keys (see `itemKey`). */
  selectedKeys: string[];
  /** Layers whose properties each have a row. */
  openLayers: string[];
  /** Last stagger settings, reused when the dialog reopens. */
  stagger: StaggerSettings;
  clipboard: MotionClipboard | null;

  setExpanded: (expanded: boolean) => void;
  setDockHeight: (dockHeight: number) => void;
  setHeight: (height: number) => void;
  setZoom: (pxPerSecond: number | null) => void;
  setSelectedKeys: (keys: string[]) => void;
  toggleLayer: (layerId: string) => void;
  setStagger: (settings: StaggerSettings) => void;
  setClipboard: (clipboard: MotionClipboard | null) => void;
}

export const useTimelineStore = create<TimelineState>((set) => ({
  expanded: false,
  height: TIMELINE_HEIGHT.default,
  dockHeight: 0,
  pxPerSecond: null,
  selectedKeys: [],
  openLayers: [],
  stagger: { order: 'stack', interval: 150 },
  clipboard: null,

  setExpanded: (expanded) => set({ expanded }),
  setDockHeight: (dockHeight) => set({ dockHeight }),
  setHeight: (height) =>
    set({
      height: Math.round(
        Math.max(TIMELINE_HEIGHT.min, Math.min(TIMELINE_HEIGHT.max, height)),
      ),
    }),
  setZoom: (pxPerSecond) =>
    set({
      pxPerSecond:
        pxPerSecond === null
          ? null
          : Math.max(
              TIMELINE_ZOOM.min,
              Math.min(TIMELINE_ZOOM.max, pxPerSecond),
            ),
    }),
  setSelectedKeys: (selectedKeys) => set({ selectedKeys }),
  toggleLayer: (layerId) =>
    set(({ openLayers }) => ({
      openLayers: openLayers.includes(layerId)
        ? openLayers.filter((id) => id !== layerId)
        : [...openLayers, layerId],
    })),
  setStagger: (stagger) => set({ stagger }),
  setClipboard: (clipboard) => set({ clipboard }),
}));

export const timelineStore = useTimelineStore;
