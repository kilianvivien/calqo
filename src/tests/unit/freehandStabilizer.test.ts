import { describe, expect, it } from 'vitest';
import {
  stabilizeStroke,
  strokeCorners,
} from '@/editor/canvas/freehandGeometry';

/** Deterministic jitter so the comparison is stable. */
function jitter(i: number): number {
  const v = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return (v - Math.floor(v) - 0.5) * 5;
}

function deviation(points: number[], expectedY: (x: number) => number): number {
  let total = 0;
  for (let i = 0; i < points.length; i += 2)
    total += Math.abs(points[i + 1] - expectedY(points[i]));
  return total / (points.length / 2);
}

describe('freehand stabilizer', () => {
  it('leaves raw input untouched at strength 0', () => {
    const points = [0, 0, 5, 3, 10, 1, 15, 4];
    expect(stabilizeStroke(points, 0)).toEqual(points);
  });

  it('reduces jitter on a slow curve while keeping the sample count', () => {
    const raw: number[] = [];
    for (let i = 0; i <= 80; i += 1)
      raw.push(i * 3, 100 + Math.sin(i / 12) * 30 + jitter(i));
    const curve = (x: number) => 100 + Math.sin(x / 3 / 12) * 30;
    const smooth = stabilizeStroke(raw, 6);
    expect(smooth).toHaveLength(raw.length);
    expect(deviation(smooth, curve)).toBeLessThan(deviation(raw, curve) * 0.6);
  });

  it('keeps endpoints exactly, so a quick flick keeps its reach', () => {
    const flick = [0, 0, 18, 2, 40, 1, 70, 6, 90, 3];
    const smooth = stabilizeStroke(flick, 10);
    expect(smooth.slice(0, 2)).toEqual([0, 0]);
    expect(smooth.slice(-2)).toEqual([90, 3]);
  });

  it('preserves a deliberate corner in a tight turn', () => {
    const raw: number[] = [];
    for (let i = 0; i <= 30; i += 1) raw.push(i * 4, 200 + jitter(i) * 0.3);
    for (let i = 1; i <= 30; i += 1)
      raw.push(120 + jitter(i) * 0.3, 200 - i * 4);
    const corners = strokeCorners(raw);
    expect(corners).toContain(30);
    const smooth = stabilizeStroke(raw, 8);
    expect(smooth[60]).toBe(raw[60]);
    expect(smooth[61]).toBe(raw[61]);
  });
});
