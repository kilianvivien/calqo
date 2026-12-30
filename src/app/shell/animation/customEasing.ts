import {
  BEZIER_Y_RANGE,
  type BezierEasing,
  type Easing,
  type EasingName,
  type SpringEasing,
  type StepsEasing,
} from '@/lib/schema';

export const DEFAULT_STEPS: StepsEasing = { type: 'steps', count: 4 };
export const DEFAULT_SPRING: SpringEasing = { type: 'spring', bounce: 0.3 };

/** Handles that look like each named easing. A spring and `bounce` have no such
 * curve, so they start from the default one. */
const HANDLES: Partial<
  Record<EasingName, [x1: number, y1: number, x2: number, y2: number]>
> = {
  linear: [0.33, 0.33, 0.67, 0.67],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  overshoot: [0.34, 1.56, 0.64, 1],
};

const DEFAULT_HANDLES = [0.42, 0, 0.58, 1] as const;

/** A custom curve that starts from the easing already in use. */
export function curveFrom(easing: Easing): BezierEasing {
  if (typeof easing === 'object' && easing.type === 'bezier') return easing;
  const [x1, y1, x2, y2] =
    (typeof easing === 'string' && HANDLES[easing]) || DEFAULT_HANDLES;
  return { type: 'bezier', x1, y1, x2, y2 };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Move one handle, inside the range a project accepts. */
export function moveHandle(
  curve: BezierEasing,
  handle: 1 | 2,
  x: number,
  y: number,
): BezierEasing {
  const nextX = round(Math.min(1, Math.max(0, x)));
  const nextY = round(
    Math.min(BEZIER_Y_RANGE.max, Math.max(BEZIER_Y_RANGE.min, y)),
  );
  return handle === 1
    ? { ...curve, x1: nextX, y1: nextY }
    : { ...curve, x2: nextX, y2: nextY };
}
