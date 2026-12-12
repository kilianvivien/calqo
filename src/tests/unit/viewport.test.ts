import { describe, expect, it } from 'vitest';
import {
  clampPan,
  createWheelClassifier,
  fitZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  wheelZoomFactor,
  zoomAround,
  type Viewport,
} from '@/editor/canvas/viewport';
import { useUiStore } from '@/lib/state/uiStore';

const stage = { width: 1000, height: 800 };
const artboard = { width: 1080, height: 1350 };

/** Artboard point under a stage point, using the stage's own layout maths. */
function under(view: Viewport, point: { x: number; y: number }) {
  return {
    x:
      (point.x - (stage.width - artboard.width * view.zoom) / 2 - view.pan.x) /
      view.zoom,
    y:
      (point.y -
        (stage.height - artboard.height * view.zoom) / 2 -
        view.pan.y) /
      view.zoom,
  };
}

const wheel = (
  deltaY: number,
  extra: Partial<{
    deltaX: number;
    deltaMode: number;
    ctrlKey: boolean;
    metaKey: boolean;
    wheelDeltaY: number;
  }> = {},
) => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  ...extra,
});

describe('canvas viewport', () => {
  it('keeps the canvas point under the pointer fixed while zooming', () => {
    const view = { zoom: 0.5, pan: { x: 40, y: -25 } };
    const anchor = { x: 120, y: 610 };
    const before = under(view, anchor);
    const after = under(zoomAround(view, 1.7, anchor, stage), anchor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('does not drift when a zoom is clamped at its limits', () => {
    for (const zoom of [MIN_ZOOM, MAX_ZOOM]) {
      const view = { zoom, pan: { x: 30, y: 12 } };
      const beyond = zoom === MIN_ZOOM ? 0.001 : 100;
      expect(zoomAround(view, beyond, { x: 5, y: 5 }, stage)).toEqual(view);
    }
  });

  it('zooms the store about the canvas centre', () => {
    useUiStore.getState().setViewport({ zoom: 1, pan: { x: 80, y: -60 } });
    const center = { x: stage.width / 2, y: stage.height / 2 };
    const before = under(useUiStore.getState(), center);
    useUiStore.getState().setZoom(2);
    const after = under(useUiStore.getState(), center);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('never lets the artboard leave the canvas', () => {
    const lost = { zoom: 0.5, pan: { x: 9999, y: -9999 } };
    const { pan } = clampPan(lost, stage, artboard);
    const left = (stage.width - artboard.width * 0.5) / 2 + pan.x;
    const bottom =
      (stage.height - artboard.height * 0.5) / 2 +
      pan.y +
      artboard.height * 0.5;
    expect(left).toBeLessThan(stage.width);
    expect(bottom).toBeGreaterThan(0);
  });

  it('fits without enlarging, even before the stage is measured', () => {
    expect(fitZoom(stage, { width: 100, height: 100 })).toBe(1);
    expect(fitZoom({ width: 1, height: 1 }, artboard)).toBe(MIN_ZOOM);
  });
});

describe('wheel input', () => {
  it.each([
    ['macOS wheel, slow notch', wheel(4.000244140625, { wheelDeltaY: -120 })],
    ['WebKit wheel, slow notch', wheel(4.000244140625)],
    ['whole steps', wheel(-120, { wheelDeltaY: 120 })],
    ['line units', wheel(3, { deltaMode: 1 })],
  ])('zooms with a mouse: %s', (_name, event) => {
    expect(createWheelClassifier()(event, 0)).toBe('zoom');
  });

  it('pans through a whole trackpad swipe, momentum included', () => {
    const classify = createWheelClassifier();
    const deltas = [1, 3, 14, 40, 80, 52, 40, 9, 1];
    expect(
      deltas.map((d, i) => classify(wheel(d, { wheelDeltaY: -3 * d }), i * 16)),
    ).toEqual(deltas.map(() => 'pan'));
  });

  it('decides again after a pause', () => {
    const classify = createWheelClassifier();
    expect(classify(wheel(2), 0)).toBe('pan');
    expect(classify(wheel(120), 1000)).toBe('zoom');
  });

  it('always zooms for a pinch or Cmd + scroll', () => {
    const classify = createWheelClassifier();
    expect(classify(wheel(1.5, { ctrlKey: true }), 0)).toBe('zoom');
    expect(classify(wheel(2, { metaKey: true }), 10)).toBe('zoom');
    expect(classify(wheel(2), 20)).toBe('pan');
  });

  it('zooms in on negative deltas, in bounded and reversible steps', () => {
    expect(wheelZoomFactor(wheel(-120))).toBeGreaterThan(1);
    expect(wheelZoomFactor(wheel(5000))).toBeGreaterThan(0.75);
    expect(
      wheelZoomFactor(wheel(-3, { ctrlKey: true })) *
        wheelZoomFactor(wheel(3, { ctrlKey: true })),
    ).toBeCloseTo(1);
    expect(wheelZoomFactor(wheel(0, { ctrlKey: true }))).toBe(1);
  });
});
