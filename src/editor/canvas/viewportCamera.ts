import { prefersReducedMotion } from '@/lib/utils/reducedMotion';
import { useUiStore } from '@/lib/state/uiStore';
import {
  clampPan,
  clampZoom,
  DOUBLE_TAP_ZOOM,
  fitZoom,
  zoomAround,
  type Point,
  type Size,
  type Viewport,
} from './viewport';

/** Time constant of the glide used by stepped zooms, in ms. */
const GLIDE_MS = 55;

/** Drives `uiStore` zoom/pan for one mounted stage. Continuous input (pinch,
 * trackpad scroll, hand drag) applies directly; steps (wheel notch, double tap,
 * fit) glide to their target so the canvas never jumps. */
export function createViewportCamera(
  bounds: () => { stage: Size; artboard: Size },
) {
  let frame = 0;
  let target: { zoom: number; anchor: Point; fitted: boolean } | null = null;

  const current = (): Viewport => {
    const { zoom, pan } = useUiStore.getState();
    return { zoom, pan };
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    target = null;
  };
  const commit = (view: Viewport, fitted = false) => {
    const { stage, artboard } = bounds();
    useUiStore.getState().setViewport(clampPan(view, stage, artboard), fitted);
  };
  const fittedView = (): Viewport => {
    const { stage, artboard } = bounds();
    return { zoom: fitZoom(stage, artboard), pan: { x: 0, y: 0 } };
  };
  const finish = () => {
    if (!target) return;
    const { zoom, anchor, fitted } = target;
    const view = fitted
      ? fittedView()
      : zoomAround(current(), zoom, anchor, bounds().stage);
    stop();
    commit(view, fitted);
  };

  const glide = (next: NonNullable<typeof target>) => {
    target = next;
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    if (frame) return;
    let last = performance.now();
    const tick = (now: number) => {
      if (!target) return;
      const t = 1 - Math.exp(-Math.max(1, now - last) / GLIDE_MS);
      last = now;
      const view = current();
      const gap = Math.log(target.zoom / view.zoom);
      const nearPan =
        !target.fitted || Math.hypot(view.pan.x, view.pan.y) < 0.5;
      if (Math.abs(gap) < 0.002 && nearPan) {
        finish();
        return;
      }
      const zoom = view.zoom * Math.exp(gap * t);
      commit(
        target.fitted
          ? { zoom, pan: { x: view.pan.x * (1 - t), y: view.pan.y * (1 - t) } }
          : zoomAround(view, zoom, target.anchor, bounds().stage),
      );
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };

  return {
    stop,
    /** Set an absolute view, e.g. while a gesture tracks the fingers. */
    set(view: Viewport) {
      stop();
      commit(view);
    },
    panBy(dx: number, dy: number) {
      stop();
      const view = current();
      commit({ ...view, pan: { x: view.pan.x + dx, y: view.pan.y + dy } });
    },
    zoomBy(factor: number, anchor: Point) {
      stop();
      const view = current();
      commit(zoomAround(view, view.zoom * factor, anchor, bounds().stage));
    },
    /** Stepped zoom. Quick repeats add up on the pending target. */
    stepBy(factor: number, anchor: Point) {
      const from =
        target && !target.fitted ? target.zoom : useUiStore.getState().zoom;
      glide({ zoom: clampZoom(from * factor), anchor, fitted: false });
    },
    /** Show the whole artboard; `animate` is for an explicit user request. */
    fit(animate: boolean) {
      const view = fittedView();
      if (animate) {
        glide({ zoom: view.zoom, anchor: { x: 0, y: 0 }, fitted: true });
        return;
      }
      stop();
      commit(view, true);
    },
    /** Double tap: enlarge the tapped spot, or return to fit when enlarged. */
    toggleZoom(anchor: Point) {
      const fit = fittedView().zoom;
      if (useUiStore.getState().zoom > fit * 1.05) this.fit(true);
      else
        glide({
          zoom: clampZoom(fit * DOUBLE_TAP_ZOOM),
          anchor,
          fitted: false,
        });
    },
  };
}

export type ViewportCamera = ReturnType<typeof createViewportCamera>;
