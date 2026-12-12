/** Camera maths and wheel-device detection for the desktop canvas. Kept free of
 * React and Konva so navigation stays unit-testable.
 *
 * `pan` is the offset (screen px) of the artboard centre from the stage centre,
 * so a resized stage keeps showing the same spot and centre-anchored zoom is
 * just a rescaled pan. */

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Viewport {
  zoom: number;
  pan: Point;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
/** One press of +/−, the menu commands or their shortcuts. */
export const ZOOM_STEP = 1.25;
/** Enlargement applied by a double tap on a fitted canvas. */
export const DOUBLE_TAP_ZOOM = 2;
/** Room left around a fitted artboard, total per axis. */
const FIT_MARGIN = 96;
/** Part of the artboard that always stays on screen, so it cannot get lost. */
const KEEP_VISIBLE = 64;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function fitZoom(stage: Size, artboard: Size): number {
  return clampZoom(
    Math.min(
      (stage.width - FIT_MARGIN) / artboard.width,
      (stage.height - FIT_MARGIN) / artboard.height,
      1,
    ),
  );
}

/** Zoom while the canvas point under `anchor` (stage px) stays put. */
export function zoomAround(
  view: Viewport,
  zoom: number,
  anchor: Point,
  stage: Size,
): Viewport {
  const next = clampZoom(zoom);
  const ratio = next / view.zoom;
  const ax = anchor.x - stage.width / 2;
  const ay = anchor.y - stage.height / 2;
  return {
    zoom: next,
    pan: {
      x: ax - (ax - view.pan.x) * ratio,
      y: ay - (ay - view.pan.y) * ratio,
    },
  };
}

export function clampPan(
  view: Viewport,
  stage: Size,
  artboard: Size,
): Viewport {
  const limit = (stageSide: number, artSide: number) => {
    const drawn = artSide * view.zoom;
    return Math.max(0, (stageSide + drawn) / 2 - Math.min(KEEP_VISIBLE, drawn));
  };
  const maxX = limit(stage.width, artboard.width);
  const maxY = limit(stage.height, artboard.height);
  return {
    zoom: view.zoom,
    pan: {
      x: Math.min(maxX, Math.max(-maxX, view.pan.x)),
      y: Math.min(maxY, Math.max(-maxY, view.pan.y)),
    },
  };
}

export type WheelIntent = 'zoom' | 'pan';
type WheelInput = Pick<
  WheelEvent,
  'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey'
> & { wheelDeltaY?: number };

/** Quiet time after which the next wheel event starts a new gesture. */
const GESTURE_GAP_MS = 250;

/** Browsers do not say which device a wheel event comes from. A notched mouse
 * wheel starts with a whole step: line units, an accelerated fraction
 * (4.0002…), a multiple of 40, or a legacy `wheelDelta` that is not three times
 * the pixel delta. A trackpad or Magic Mouse starts with a few whole pixels. */
function startsLikeMouseWheel(event: WheelInput): boolean {
  if (event.deltaMode !== 0) return true;
  const size = Math.abs(event.deltaY);
  if (event.deltaX !== 0 || size < 4) return false;
  if (!Number.isInteger(event.deltaY) || size % 40 === 0) return true;
  return (
    event.wheelDeltaY !== undefined &&
    Math.abs(Math.abs(event.wheelDeltaY) - 3 * size) > 1
  );
}

/** Decide between zoom and pan once per gesture. Deciding per event would let a
 * fast trackpad swipe flip to zooming half-way through. Pinches (reported with
 * `ctrlKey`) and Cmd/Ctrl + scroll always zoom. */
export function createWheelClassifier() {
  let last = -Infinity;
  let mouse = false;
  return (event: WheelInput, now: number): WheelIntent => {
    if (event.ctrlKey || event.metaKey) {
      last = -Infinity;
      return 'zoom';
    }
    if (now - last > GESTURE_GAP_MS) mouse = startsLikeMouseWheel(event);
    else if (event.deltaX !== 0) mouse = false;
    last = now;
    return mouse ? 'zoom' : 'pan';
  };
}

/** Scale factor for one zooming wheel event. Pinches and Cmd + scroll follow
 * the fingers; a notched wheel moves in bounded steps whatever its
 * acceleration. */
export function wheelZoomFactor(event: WheelInput): number {
  if (event.deltaY === 0) return 1;
  const size = Math.abs(event.deltaY);
  const notch = event.deltaMode !== 0 || startsLikeMouseWheel(event);
  const amount =
    event.ctrlKey && size < 40
      ? size * 0.01
      : notch || !(event.ctrlKey || event.metaKey)
        ? Math.min(0.24, Math.max(0.08, size * 0.0016))
        : Math.min(0.24, size * 0.005);
  return Math.exp(-Math.sign(event.deltaY) * amount);
}
