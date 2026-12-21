import { describe, expect, it } from 'vitest';
import {
  anchorsInRect,
  contours,
  moveAnchors,
  openEndpoints,
  pathData,
  resumeFrom,
} from '@/editor/paths/geometry';
import type { PathSegment } from '@/lib/schema';

const open: PathSegment[] = [
  { x: 0, y: 0, outX: 10, outY: 0 },
  { x: 50, y: 50, inX: -10, inY: 0 },
  { x: 100, y: 0 },
];
const closed: PathSegment[] = [
  { x: 200, y: 0, move: true },
  { x: 250, y: 0 },
  { x: 250, y: 50, close: true },
];

describe('pen resume', () => {
  it('lists only the endpoints of open contours', () => {
    expect(openEndpoints([...open, ...closed])).toEqual([0, 2]);
  });

  it('resuming from the end keeps the order and puts the contour last', () => {
    // Closed contour first, open one second (index 5 is its end).
    const both = [...closed, { ...open[0], move: true }, ...open.slice(1)];
    const next = resumeFrom(both, 5)!;
    expect(next.at(-1)).toMatchObject({ x: 100, y: 0 });
    expect(contours(next)).toHaveLength(2);
    expect(next.at(-1)!.close).toBeFalsy();
  });

  it('resuming from the start reverses the contour without changing its shape', () => {
    const next = resumeFrom(open, 0)!;
    expect(next.map((n) => [n.x, n.y])).toEqual([
      [100, 0],
      [50, 50],
      [0, 0],
    ]);
    // Same curve drawn backwards: handles swap sides.
    expect(next[2]).toMatchObject({ inX: 10, inY: 0 });
    expect(next[1]).toMatchObject({ outX: -10, outY: 0 });
    expect(pathData(next)).not.toBe('');
  });

  it('refuses a middle anchor or a closed contour', () => {
    expect(resumeFrom(open, 1)).toBeNull();
    expect(resumeFrom([...open, ...closed], 3)).toBeNull();
  });
});

describe('multi-anchor editing', () => {
  it('moves only the chosen anchors and keeps their handles relative', () => {
    const next = moveAnchors(open, [0, 2], 5, -5);
    expect(next[0]).toMatchObject({ x: 5, y: -5, outX: 10 });
    expect(next[1]).toBe(open[1]);
    expect(next[2]).toMatchObject({ x: 105, y: -5 });
  });

  it('collects anchors inside a marquee drawn in any direction', () => {
    expect(anchorsInRect(open, { x: 120, y: 60 }, { x: 40, y: -10 })).toEqual([
      1, 2,
    ]);
  });
});
