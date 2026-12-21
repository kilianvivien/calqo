/** Geometry for pressure-sensitive freehand strokes. Konva lines and SVG paths
 * only support one stroke width, so a variable-width stroke (Apple Pencil /
 * stylus force) is drawn as a closed, filled ribbon: the centerline is offset
 * perpendicular by half the local width on each side. Shared by the canvas
 * renderer, the raster exporter, and the SVG exporter so all three agree. */

/** Width multiplier bounds for the pressure→width mapping. A light touch thins
 * the line, a heavy press fattens it; pressure 0.5 (the PointerEvent default
 * for devices without force) maps exactly to the base brush width. */
const MIN_WIDTH_FACTOR = 0.3;
const MAX_WIDTH_FACTOR = 1.7;

/** Floor so a zero-force sample still leaves visible ink. */
const MIN_POINT_WIDTH = 0.5;

/** Stylus pressure (0–1) for a brush sample, or null when the device reports
 * none (mouse, trackpad, finger — their constant readings carry no signal).
 * Pens surface as PointerEvents with `pressure`; Apple Pencil through Safari
 * touch events reports `Touch.force` with `touchType: 'stylus'`. */
export function stylusPressure(evt: MouseEvent | TouchEvent): number | null {
  if ('touches' in evt) {
    const touch = evt.touches[0] as (Touch & { touchType?: string }) | undefined;
    if (!touch || touch.touchType !== 'stylus') return null;
    return Math.min(1, Math.max(0, touch.force ?? 0));
  }
  const pointer = evt as MouseEvent & Partial<PointerEvent>;
  if (pointer.pointerType === 'pen' && typeof pointer.pressure === 'number') {
    return Math.min(1, Math.max(0, pointer.pressure));
  }
  return null;
}

/** In-flight pressure samples for a brush stroke, aligned with its points.
 * `real` flips once any sample came from an actual force-reporting device. */
export type PressureTrace = { values: number[]; real: boolean };

export function appendPressure(trace: PressureTrace, evt: MouseEvent | TouchEvent): void {
  const pressure = stylusPressure(evt);
  trace.values.push(pressure ?? 0.5);
  if (pressure != null) trace.real = true;
}

/** Map raw pressure samples (0–1) onto per-point stroke widths in px. */
export function pressuresToWidths(pressures: number[], baseWidth: number): number[] {
  return pressures.map((pressure) => {
    const t = Math.min(1, Math.max(0, pressure));
    const width = baseWidth * (MIN_WIDTH_FACTOR + (MAX_WIDTH_FACTOR - MIN_WIDTH_FACTOR) * t);
    return Math.max(MIN_POINT_WIDTH, Math.round(width * 100) / 100);
  });
}

/** Named width treatments that give each brush style a distinct body. A
 * profile maps per-point base widths (the flat brush size, or pressure-derived
 * widths when a stylus reported force) to the widths stored on the layer —
 * and since the canvas renderer and both exporters all consume `pointWidths`,
 * every output agrees for free.
 * - `taper`: ink-pen entry/exit — the stroke eases in from and out to a point.
 * - `chisel`: 45° calligraphy nib — one diagonal draws broad, the other thin.
 * - `grain` / `grain-soft`: dry media — jittered widths roughen the ribbon
 *   edge (chalk crumbles harder than wax). */
export type BrushProfile = 'reverse' | 'flick' | 'petal' | 'ripple' | 'beads' | 'dry' | 'taper' | 'chisel' | 'grain' | 'grain-soft';

/** Cumulative arc-length parameter (0–1) per point pair. */
function arcParams(points: number[]): number[] {
  const n = Math.floor(points.length / 2);
  const t = new Array<number>(n).fill(0);
  let total = 0;
  for (let i = 1; i < n; i += 1) {
    total += Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]);
    t[i] = total;
  }
  if (total > 0) for (let i = 0; i < n; i += 1) t[i] /= total;
  return t;
}

function smoothstep(edge: number, x: number): number {
  const c = Math.min(1, Math.max(0, x / edge));
  return c * c * (3 - 2 * c);
}

/** Deterministic per-stroke PRNG (mulberry32) seeded from the geometry, so a
 * grain profile paints the same edge on every repaint and in every export. */
function strokeRandom(points: number[]): () => number {
  let seed = 2166136261;
  const step = Math.max(2, Math.floor(points.length / 32) * 2);
  for (let i = 0; i < points.length; i += step) {
    seed ^= Math.round((points[i] - points[0]) * 10) & 0xffff;
    seed = Math.imul(seed, 16777619);
  }
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Apply a brush profile to per-point base widths (one per x/y pair). */
export function brushProfileWidths(
  profile: BrushProfile,
  points: number[],
  baseWidths: number[],
): number[] {
  const n = Math.min(Math.floor(points.length / 2), baseWidths.length);
  const widths = baseWidths.slice(0, n);
  if (n < 2) return widths;
  if (
    profile === 'flick' ||
    profile === 'petal' ||
    profile === 'ripple' ||
    profile === 'beads'
  ) {
    const t = arcParams(points);
    return widths.map((w, i) => {
      const phase = t[i] * Math.PI;
      const scale =
        profile === 'flick'
          ? (1 - t[i]) ** 1.5
          : profile === 'petal'
            ? Math.sin(phase) ** 2
            : profile === 'ripple'
              ? 0.55 + 0.45 * Math.sin(phase * 8)
              : Math.sin(phase * 8) ** 6;
      return Math.max(MIN_POINT_WIDTH, w * (0.08 + 0.92 * scale));
    });
  }
  if (profile === 'taper') {
    const t = arcParams(points);
    return widths.map((w, i) => {
      const ramp = Math.min(smoothstep(0.22, t[i]), smoothstep(0.22, 1 - t[i]));
      return Math.max(MIN_POINT_WIDTH, w * (0.18 + 0.82 * ramp));
    });
  }
  if (profile === 'chisel' || profile === 'reverse') {
    const nib = ((profile === 'reverse' ? -1 : 1) * Math.PI) / 4;
    return widths.map((w, i) => {
      const from = Math.max(0, i - 1) * 2;
      const to = Math.min(n - 1, i + 1) * 2;
      const angle = Math.atan2(
        points[to + 1] - points[from + 1],
        points[to] - points[from],
      );
      return Math.max(
        MIN_POINT_WIDTH,
        w * (0.35 + 0.85 * Math.abs(Math.sin(angle - nib))),
      );
    });
  }
  const amp = profile === 'dry' ? 0.95 : profile === 'grain' ? 0.42 : 0.22;
  const rand = strokeRandom(points);
  return widths.map((w) =>
    Math.max(MIN_POINT_WIDTH, w * (1 - amp + rand() * amp * 2)),
  );
}

interface StrokeSample {
  x: number;
  y: number;
  w: number;
}

/** Pair up a flat point list with per-point widths, padding a short width list
 * with its last value and dropping near-duplicate samples (they produce
 * degenerate normals). */
function toSamples(points: number[], widths: number[]): StrokeSample[] {
  const samples: StrokeSample[] = [];
  for (let i = 0; i * 2 + 1 < points.length; i += 1) {
    const x = points[i * 2];
    const y = points[i * 2 + 1];
    const w = widths[Math.min(i, widths.length - 1)] ?? MIN_POINT_WIDTH;
    const prev = samples[samples.length - 1];
    if (prev && Math.hypot(x - prev.x, y - prev.y) < 0.05) {
      prev.w = Math.max(prev.w, w);
      continue;
    }
    samples.push({ x, y, w: Math.max(MIN_POINT_WIDTH, w) });
  }
  return samples;
}

/** One pass of a 3-tap moving average over widths, so pressure jitter between
 * consecutive samples doesn't scallop the ribbon edge. */
function smoothWidths(samples: StrokeSample[]): void {
  if (samples.length < 3) return;
  const w = samples.map((s) => s.w);
  for (let i = 1; i < samples.length - 1; i += 1) {
    samples[i].w = (w[i - 1] + w[i] + w[i + 1]) / 3;
  }
}

/** Chaikin corner cutting on the centerline (widths interpolated alongside):
 * gives the smooth curvature Konva's `tension` would, but on plain polygon
 * data the offsetting step and exporters can consume directly. */
function chaikin(samples: StrokeSample[]): StrokeSample[] {
  if (samples.length < 3) return samples;
  const out: StrokeSample[] = [samples[0]];
  for (let i = 0; i < samples.length - 1; i += 1) {
    const a = samples[i];
    const b = samples[i + 1];
    out.push(
      { x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25, w: a.w * 0.75 + b.w * 0.25 },
      { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75, w: a.w * 0.25 + b.w * 0.75 },
    );
  }
  out.push(samples[samples.length - 1]);
  return out;
}

/** Build the closed outline polygon (flat x/y list) for a variable-width
 * stroke: centerline `points` plus one width per point pair. Returns [] when
 * there is not enough geometry for a ribbon — callers fall back to a
 * constant-width line. */
export function pressureOutlinePoints(points: number[], widths: number[]): number[] {
  let samples = toSamples(points, widths);
  if (samples.length < 2) return [];
  smoothWidths(samples);
  smoothWidths(samples);
  samples = chaikin(chaikin(samples));

  const n = samples.length;
  const left: number[] = [];
  const right: number[] = [];
  const direction = (i: number): { x: number; y: number } => {
    const from = samples[Math.max(0, i - 1)];
    const to = samples[Math.min(n - 1, i + 1)];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };

  for (let i = 0; i < n; i += 1) {
    const { x, y, w } = samples[i];
    const dir = direction(i);
    const half = w / 2;
    left.push(x - dir.y * half, y + dir.x * half);
    right.unshift(x + dir.y * half, y - dir.x * half);
  }

  // Tip points along the tangent give the ends a rounded-cap silhouette.
  const startDir = direction(0);
  const endDir = direction(n - 1);
  const start = samples[0];
  const end = samples[n - 1];
  return [
    start.x - startDir.x * (start.w / 2),
    start.y - startDir.y * (start.w / 2),
    ...left,
    end.x + endDir.x * (end.w / 2),
    end.y + endDir.y * (end.w / 2),
    ...right,
  ];
}

// ---------------------------------------------------------------------------
// Stabilization (roadmap 1.2, Phase 2 §1)
// ---------------------------------------------------------------------------

/** Strength range for the brush stabilizer. 0 keeps raw input. */
export const STABILIZER_MAX = 10;

/** Turn (radians) above which a sharp change of direction counts as a
 * deliberate corner that smoothing must keep. */
const CORNER_TURN = (70 * Math.PI) / 180;

/** Indexes (point pairs) of deliberate corners: sharp, local maxima of turn
 * measured over a small arc so sensor jitter does not register. */
export function strokeCorners(points: number[], reach = 8): number[] {
  const n = Math.floor(points.length / 2);
  if (n < 5) return [];
  const px = (i: number) => points[i * 2];
  const py = (i: number) => points[i * 2 + 1];
  /** Nearest sample at least `reach` px away along the stroke, walking by `step`. */
  const far = (i: number, step: 1 | -1) => {
    let j = i;
    while (j + step >= 0 && j + step < n) {
      j += step;
      if (Math.hypot(px(j) - px(i), py(j) - py(i)) >= reach) return j;
    }
    // The arc ran out before reaching `reach`: too close to an endpoint to judge.
    return -1;
  };
  const turns = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i += 1) {
    const a = far(i, -1);
    const b = far(i, 1);
    if (a < 0 || b < 0) continue;
    const ax = px(i) - px(a);
    const ay = py(i) - py(a);
    const bx = px(b) - px(i);
    const by = py(b) - py(i);
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    const cos = (ax * bx + ay * by) / (la * lb);
    turns[i] = Math.acos(Math.max(-1, Math.min(1, cos)));
  }
  const corners: number[] = [];
  for (let i = 1; i < n - 1; i += 1) {
    if (turns[i] < CORNER_TURN) continue;
    // Keep only the sharpest sample of a run.
    let peak = true;
    for (let k = Math.max(1, i - 3); k <= Math.min(n - 2, i + 3); k += 1) {
      if (turns[k] > turns[i] || (turns[k] === turns[i] && k < i)) peak = false;
    }
    if (peak) corners.push(i);
  }
  return corners;
}

/**
 * Smooth a freehand centerline with a Gaussian window whose width grows with
 * `strength` (0–10). Endpoints and deliberate corners stay exactly where they
 * were drawn and the window never reaches across them, so a quick flick keeps
 * its length and a tight turn keeps its point. The output has the same number
 * of samples as the input, so pressure values stay aligned point for point.
 */
export function stabilizeStroke(points: number[], strength: number): number[] {
  const s = Math.max(0, Math.min(STABILIZER_MAX, strength));
  const n = Math.floor(points.length / 2);
  if (s === 0 || n < 3) return points.slice();
  const radius = Math.max(1, Math.round(s * 1.6));
  const sigma = radius / 2;
  const anchors = new Set([0, n - 1, ...strokeCorners(points)]);
  const sorted = [...anchors].sort((a, b) => a - b);
  const pass = (source: number[]): number[] => {
    const out = source.slice();
    for (let segment = 0; segment < sorted.length - 1; segment += 1) {
      const lo = sorted[segment];
      const hi = sorted[segment + 1];
      for (let i = lo + 1; i < hi; i += 1) {
        // Shrink the window near anchors so they pull the curve into place.
        const reach = Math.min(radius, i - lo, hi - i);
        let sx = 0;
        let sy = 0;
        let sw = 0;
        for (let k = -reach; k <= reach; k += 1) {
          const w = Math.exp(-(k * k) / (2 * sigma * sigma));
          sx += source[(i + k) * 2] * w;
          sy += source[(i + k) * 2 + 1] * w;
          sw += w;
        }
        out[i * 2] = sx / sw;
        out[i * 2 + 1] = sy / sw;
      }
    }
    return out;
  };
  // "Twicing" (2·S − S∘S) removes most of the shrinkage a plain blur causes on
  // genuine curves while still filtering hand tremor.
  const once = pass(points);
  const twice = pass(once);
  const out = points.slice();
  for (let i = 1; i < n - 1; i += 1) {
    if (anchors.has(i)) continue;
    out[i * 2] = Math.round((2 * once[i * 2] - twice[i * 2]) * 100) / 100;
    out[i * 2 + 1] =
      Math.round((2 * once[i * 2 + 1] - twice[i * 2 + 1]) * 100) / 100;
  }
  return out;
}
