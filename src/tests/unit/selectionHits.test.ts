import { describe, expect, it } from 'vitest';
import {
  applyMarquee,
  clickTarget,
  cycleTarget,
  hitStrokeWidthFor,
  layerBounds,
  marqueeHits,
  marqueeModifiers,
} from '@/editor/canvas/selectionHits';
import type { CalqoLayer } from '@/lib/schema';

const layer = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  extra: object = {},
) =>
  ({
    id,
    name: id,
    type: 'shape',
    shape: 'rect',
    x,
    y,
    w,
    h,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fill: { type: 'solid', color: '#000' },
    ...extra,
  }) as unknown as CalqoLayer;

const layers = [
  layer('a', 0, 0, 50, 50),
  layer('b', 100, 0, 50, 50),
  layer('locked', 10, 10, 10, 10, { locked: true }),
  layer('hidden', 10, 10, 10, 10, { visible: false }),
];

describe('marquee', () => {
  it('intersects by default and can require full containment', () => {
    const rect = { x1: 40, y1: 40, x2: 120, y2: 60 };
    expect(marqueeHits(layers, rect, 'intersect')).toEqual(['a', 'b']);
    expect(marqueeHits(layers, rect, 'contain')).toEqual([]);
    expect(
      marqueeHits(layers, { x1: -1, y1: -1, x2: 60, y2: 60 }, 'contain'),
    ).toEqual(['a']);
  });

  it('never picks locked or hidden layers', () => {
    expect(
      marqueeHits(layers, { x1: 0, y1: 0, x2: 30, y2: 30 }, 'contain'),
    ).toEqual([]);
  });

  it('adds, removes or replaces with modifiers', () => {
    expect(
      marqueeModifiers({
        shiftKey: true,
        altKey: false,
        metaKey: false,
        ctrlKey: false,
      }),
    ).toEqual({ op: 'add', mode: 'intersect' });
    expect(
      marqueeModifiers({
        shiftKey: false,
        altKey: true,
        metaKey: true,
        ctrlKey: false,
      }),
    ).toEqual({ op: 'remove', mode: 'contain' });
    expect(applyMarquee(['a'], ['b'], 'add')).toEqual(['a', 'b']);
    expect(applyMarquee(['a', 'b'], ['b'], 'remove')).toEqual(['a']);
    expect(applyMarquee(['a'], ['b'], 'replace')).toEqual(['b']);
  });

  it('measures rotated layers by their real footprint', () => {
    const b = layerBounds({ x: 0, y: 0, w: 100, h: 10, rotation: 90 });
    expect(b.x1).toBeCloseTo(-10);
    expect(b.x2).toBeCloseTo(0);
    expect(b.y2).toBeCloseTo(100);
  });
});

describe('click picking', () => {
  it('cycles through overlapping layers, wrapping to the top', () => {
    expect(cycleTarget(['top', 'mid', 'bottom'], [])).toBe('top');
    expect(cycleTarget(['top', 'mid', 'bottom'], ['top'])).toBe('mid');
    expect(cycleTarget(['top', 'mid', 'bottom'], ['bottom'])).toBe('top');
  });

  it('selects the group normally and a member directly with ⌘', () => {
    const chain = ['child', 'inner-group', 'group'];
    expect(clickTarget(chain, false, [])).toBe('group');
    expect(clickTarget(chain, true, [])).toBe('child');
    // Once inside the group, clicking a selected member keeps it.
    expect(clickTarget(chain, false, ['child'])).toBe('child');
  });

  it('keeps the stroke hit area constant on screen', () => {
    expect(hitStrokeWidthFor(1, 1)).toBe(14);
    expect(hitStrokeWidthFor(1, 4)).toBe(3.5);
    expect(hitStrokeWidthFor(1, 0.25)).toBe(56);
    expect(hitStrokeWidthFor(80, 1)).toBe(80);
  });
});
