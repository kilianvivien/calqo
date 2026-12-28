import type {
  BezierEasing,
  Easing,
  EasingName,
  SpringEasing,
} from '@/lib/schema';

/**
 * Pure easing functions mapping a clamped 0–1 input to an output. `linear`,
 * `ease-in`, `ease-out`, and `ease-in-out` stay within 0–1. `overshoot`,
 * `bounce`, custom curves and springs MAY leave 0–1 mid-curve, but every easing
 * starts and ends exactly at 0 and 1. Callers clamp property values to the
 * animatable range after interpolation — easing never clamps the value itself.
 */
export type EasingFn = (t: number) => number;

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

const linear: EasingFn = (t) => t;
const easeIn: EasingFn = (t) => t * t;
const easeOut: EasingFn = (t) => t * (2 - t);
const easeInOut: EasingFn = (t) =>
  t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;

/** Back-style overshoot: passes above 1 before settling exactly at 1. */
const overshoot: EasingFn = (t) => {
  const s = 1.70158;
  const u = t - 1;
  return u * u * ((s + 1) * u + s) + 1;
};

/** Penner bounce-out: settles at exactly 1 with decaying bounces. */
const bounce: EasingFn = (t) => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) {
    const u = t - 1.5 / d1;
    return n1 * u * u + 0.75;
  }
  if (t < 2.5 / d1) {
    const u = t - 2.25 / d1;
    return n1 * u * u + 0.9375;
  }
  const u = t - 2.625 / d1;
  return n1 * u * u + 0.984375;
};

/** CSS `cubic-bezier()`: find the curve parameter whose x is `t`, return its y. */
function bezier({ x1, y1, x2, y2 }: BezierEasing): EasingFn {
  const at = (a: number, b: number, s: number) =>
    ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // x never decreases while both handles stay in 0–1, so bisection always
    // converges, even where the curve is vertical and Newton steps would not.
    let low = 0;
    let high = 1;
    for (let i = 0; i < 32; i++) {
      const middle = (low + high) / 2;
      if (at(x1, x2, middle) < t) low = middle;
      else high = middle;
    }
    return at(y1, y2, (low + high) / 2);
  };
}

/** Damped oscillation in normalized time. The decay is fast enough to be within
 * about 0.1% of rest at t = 1; the remainder is spread so it lands exactly. */
function spring({ bounce: amount }: SpringEasing): EasingFn {
  const damping = 1 - amount;
  const decay = 6.9 + 2.3 * damping;
  const frequency = (decay / damping) * Math.sqrt(1 - damping * damping);
  const raw: EasingFn = (t) => {
    // sin(ωt)/ω tends to t without bounce: the critically damped spring.
    const swing = frequency < 1e-6 ? t : Math.sin(frequency * t) / frequency;
    return (
      1 - Math.exp(-decay * t) * (Math.cos(frequency * t) + decay * swing)
    );
  };
  const rest = 1 - raw(1);
  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : raw(t) + rest * t);
}

const EASING_FNS: Record<EasingName, EasingFn> = {
  linear,
  'ease-in': easeIn,
  'ease-out': easeOut,
  'ease-in-out': easeInOut,
  overshoot,
  bounce,
};

export function getEasingFn(easing: Easing): EasingFn {
  if (typeof easing === 'string') return EASING_FNS[easing];
  switch (easing.type) {
    case 'bezier':
      return bezier(easing);
    case 'spring':
      return spring(easing);
    case 'steps':
      return (t) =>
        t >= 1 ? 1 : Math.floor(t * easing.count + 1e-9) / easing.count;
  }
}

/** Compare by value: custom curves and springs are objects. */
export function sameEasing(
  a: Easing | undefined,
  b: Easing | undefined,
): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.type === 'spring')
    return b.type === 'spring' && a.bounce === b.bounce;
  if (a.type === 'steps') return b.type === 'steps' && a.count === b.count;
  return (
    b.type === 'bezier' &&
    a.x1 === b.x1 &&
    a.y1 === b.y1 &&
    a.x2 === b.x2 &&
    a.y2 === b.y2
  );
}

/** Apply an easing to a clamped-0–1 progress. */
export function applyEasing(easing: Easing, t: number): number {
  return getEasingFn(easing)(clamp01(t));
}
