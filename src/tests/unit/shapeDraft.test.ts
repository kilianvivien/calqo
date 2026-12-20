import { describe, expect, it } from 'vitest';
import { draftMeasure, resolveDraft } from '@/editor/canvas/shapeDraft';

const none = { constrain: false, fromCenter: false, snap: false };
const snapCtx = {
  targets: [{ x: 300, y: 300, width: 100, height: 100 }],
  artboard: { width: 1000, height: 1000 },
  threshold: 6,
};

describe('resolveDraft', () => {
  it('passes the raw drag through with no modifiers', () => {
    const r = resolveDraft('rect', { x: 10, y: 10 }, { x: 110, y: 60 }, none);
    expect(r.start).toEqual({ x: 10, y: 10 });
    expect(r.end).toEqual({ x: 110, y: 60 });
  });

  it('Shift locks every box shape to 1:1 in the drag direction', () => {
    for (const shape of ['rect', 'ellipse', 'triangle', 'star', 'polygon']) {
      const r = resolveDraft(
        shape,
        { x: 100, y: 100 },
        { x: 40, y: 130 },
        {
          ...none,
          constrain: true,
        },
      );
      expect(r.end).toEqual({ x: 40, y: 160 });
    }
  });

  it('Shift honours a non-square natural aspect', () => {
    const r = resolveDraft(
      'star',
      { x: 0, y: 0 },
      { x: 100, y: 10 },
      {
        ...none,
        constrain: true,
      },
      { aspect: 2 },
    );
    expect(r.end).toEqual({ x: 100, y: 50 });
  });

  it('Alt draws from the centre for boxes and lines alike', () => {
    const box = resolveDraft(
      'ellipse',
      { x: 100, y: 100 },
      { x: 150, y: 120 },
      {
        ...none,
        fromCenter: true,
      },
    );
    expect(box.start).toEqual({ x: 50, y: 80 });
    expect(box.end).toEqual({ x: 150, y: 120 });
    const line = resolveDraft(
      'arrow',
      { x: 100, y: 100 },
      { x: 150, y: 120 },
      {
        ...none,
        fromCenter: true,
      },
    );
    expect(line.start).toEqual({ x: 50, y: 80 });
  });

  it('Shift snaps lines and arrows to 45° steps', () => {
    const r = resolveDraft(
      'line',
      { x: 0, y: 0 },
      { x: 100, y: 10 },
      {
        ...none,
        constrain: true,
      },
    );
    expect(r.end.y).toBe(0);
    expect(r.end.x).toBeCloseTo(Math.hypot(100, 10), 1);
  });

  it('snaps the moving corner to nearby edges and reports guides', () => {
    const r = resolveDraft(
      'rect',
      { x: 100, y: 100 },
      { x: 297, y: 203 },
      {
        ...none,
        snap: true,
      },
      { snap: snapCtx },
    );
    expect(r.end.x).toBe(300);
    expect(r.guides.some((g) => g.axis === 'x' && g.position === 300)).toBe(
      true,
    );
  });

  it('ignores snapping when it is off', () => {
    const r = resolveDraft(
      'rect',
      { x: 100, y: 100 },
      { x: 297, y: 203 },
      none,
      {
        snap: snapCtx,
      },
    );
    expect(r.end.x).toBe(297);
  });
});

describe('draftMeasure', () => {
  it('reports box size and line length/angle', () => {
    expect(draftMeasure('rect', { x: 50, y: 50 }, { x: 10, y: 80 })).toEqual({
      kind: 'box',
      w: 40,
      h: 30,
    });
    expect(draftMeasure('line', { x: 0, y: 0 }, { x: 0, y: -50 })).toEqual({
      kind: 'line',
      length: 50,
      angle: 90,
    });
  });
});
