import { describe, expect, it } from 'vitest';
import {
  easingSchema,
  migrateToCurrent,
  migrateV3ToV4,
  safeImportProject,
  type Easing,
} from '@/lib/schema';
import {
  applyEasing,
  getEasingFn,
  sameEasing,
} from '@/editor/animation/easing';
import {
  createEditableMotion,
  motionPoseAt,
  setMotionSegmentEasing,
  upsertMotionKeyframe,
} from '@/editor/animation/keyframes';
import { mcpOperationSchema } from '@/editor/mcp/operationSchemas';
import { curveFrom, moveHandle } from '@/app/shell/animation/customEasing';
import v3 from '../fixtures/v3.json';

const curve = (x1: number, y1: number, x2: number, y2: number): Easing => ({
  type: 'bezier',
  x1,
  y1,
  x2,
  y2,
});
const spring = (bounce: number): Easing => ({ type: 'spring', bounce });
const samples = Array.from({ length: 201 }, (_, i) => i / 200);

describe('custom curves', () => {
  it('matches the CSS timing functions', () => {
    // Reference values of CSS `ease` and `ease-in-out`.
    expect(applyEasing(curve(0.25, 0.1, 0.25, 1), 0.5)).toBeCloseTo(0.8024, 3);
    expect(applyEasing(curve(0.42, 0, 0.58, 1), 0.25)).toBeCloseTo(0.1292, 3);
    for (const t of samples)
      expect(applyEasing(curve(0.3, 0.3, 0.7, 0.7), t)).toBeCloseTo(t, 6);
  });

  it('starts at 0, ends at 1 and stays finite with extreme handles', () => {
    for (const easing of [curve(0, 2, 1, -1), curve(1, 0, 0, 1), curve(0, 0, 0, 0)]) {
      const fn = getEasingFn(easing);
      expect(fn(0)).toBe(0);
      expect(fn(1)).toBe(1);
      expect(samples.map(fn).every(Number.isFinite)).toBe(true);
    }
    expect(applyEasing(curve(0.68, -0.6, 0.32, 1.6), 0.2)).toBeLessThan(0);
  });
});

describe('springs', () => {
  it('never passes the target without bounce', () => {
    const values = samples.map(getEasingFn(spring(0)));
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    values.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(values[i]));
  });

  it('overshoots more with more bounce and lands without a jump', () => {
    const peak = (bounce: number) =>
      Math.max(...samples.map(getEasingFn(spring(bounce))));
    expect(peak(0.3)).toBeGreaterThan(1.02);
    expect(peak(0.8)).toBeGreaterThan(peak(0.3));
    expect(peak(0.8)).toBeLessThan(2);
    for (const bounce of [0, 0.2, 0.5, 0.8])
      expect(applyEasing(spring(bounce), 0.9999)).toBeCloseTo(1, 2);
  });
});

describe('the easing contract', () => {
  it('accepts names, curves, springs and steps, and refuses the rest', () => {
    const ok = ['bounce', curve(0, -1, 1, 2), spring(0), spring(0.8), { type: 'steps', count: 3 }];
    const bad = [
      'springy',
      curve(-0.1, 0, 1, 1),
      curve(0, 0, 1, 2.1),
      spring(0.9),
      { type: 'steps', count: 1 },
      { type: 'steps', count: 2.5 },
      curve(NaN, 0, 1, 1),
    ];
    for (const value of ok) expect(easingSchema.safeParse(value).success).toBe(true);
    for (const value of bad) expect(easingSchema.safeParse(value).success).toBe(false);
  });

  it('compares by value', () => {
    expect(sameEasing(spring(0.3), spring(0.3))).toBe(true);
    expect(sameEasing(spring(0.3), spring(0.4))).toBe(false);
    expect(sameEasing(curve(0, 0, 1, 1), curve(0, 0, 1, 1))).toBe(true);
    expect(sameEasing(curve(0, 0, 1, 1), spring(0.3))).toBe(false);
    expect(sameEasing('linear', curve(0, 0, 1, 1))).toBe(false);
    expect(sameEasing(undefined, undefined)).toBe(true);
  });

  it('opens a 1.3 project as v4 and keeps a custom curve through a save', () => {
    const raw = structuredClone(v3) as Record<string, unknown>;
    expect({ ...migrateV3ToV4(raw), schemaVersion: 3 }).toEqual(raw);
    const project = migrateToCurrent(raw) as {
      artboards: { timing?: unknown; layers: { animation?: unknown }[] }[];
    };
    const motion = setMotionSegmentEasing(
      createEditableMotion(4000),
      4000,
      1,
      curve(0.2, 0, 0, 1),
    );
    project.artboards[0].timing = { duration: 4000 };
    project.artboards[0].layers[0].animation = motion;
    const saved = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(saved.ok).toBe(true);
    if (saved.ok)
      expect(saved.project.artboards[0].layers[0].animation).toEqual(motion);
  });

  it('drives a keyframe and an agent operation', () => {
    const motion = upsertMotionKeyframe(
      createEditableMotion(1000),
      1000,
      1000,
      { dx: 100, dy: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
      spring(0.6),
    );
    const xs = samples.map((t) => motionPoseAt(motion, 1000, t * 1000).dx);
    expect(Math.max(...xs)).toBeGreaterThan(105);
    expect(xs.at(-1)).toBe(100);
    expect(
      mcpOperationSchema.safeParse({
        type: 'setLayerMotionKeyframe',
        layerId: 'a',
        timeMs: 500,
        easing: spring(0.4),
      }).success,
    ).toBe(true);
  });
});

describe('the curve editor', () => {
  it('starts from the easing in use and stays in range', () => {
    expect(curveFrom('ease-out')).toEqual(curve(0, 0, 0.58, 1));
    expect(curveFrom(spring(0.3))).toEqual(curve(0.42, 0, 0.58, 1));
    const moved = moveHandle(curveFrom('linear'), 1, -3, 9);
    expect(moved).toMatchObject({ x1: 0, y1: 2, x2: 0.67 });
    expect(easingSchema.safeParse(moved).success).toBe(true);
  });
});
