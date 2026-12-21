import type { ShapeLayer } from '@/lib/schema';

/** Corner radii in CSS order: top-left, top-right, bottom-right, bottom-left. */
export type CornerRadii = [number, number, number, number];

export type PolygonSpec = NonNullable<ShapeLayer['polygon']>;

export const POLYGON_SIDES = { min: 3, max: 24 } as const;
export const STAR_INNER = { min: 0.1, max: 0.95 } as const;
export const DEFAULT_STAR_INNER = 0.46;

/**
 * Effective per-corner radii for a rect, clamped so adjacent corners never
 * overlap (CSS's scaling rule) or exceed half the short side (Konva's). `cornerRadii` wins over the uniform
 * `cornerRadius` when present.
 */
export function layerCornerRadii(
  layer: Pick<ShapeLayer, 'cornerRadius' | 'cornerRadii' | 'w' | 'h'>,
): CornerRadii {
  const r = layer.cornerRadius ?? 0;
  const raw: CornerRadii = layer.cornerRadii
    ? [...layer.cornerRadii]
    : [r, r, r, r];
  const w = Math.abs(layer.w);
  const h = Math.abs(layer.h);
  const sums = [
    raw[0] + raw[1],
    raw[2] + raw[3],
    raw[0] + raw[3],
    raw[1] + raw[2],
  ];
  const limits = [w, w, h, h];
  let scale = 1;
  sums.forEach((sum, i) => {
    if (sum > limits[i]) scale = Math.min(scale, limits[i] / sum);
  });
  // Konva also caps each corner at half the short side; match it so the
  // canvas, SVG, HTML and boolean outlines agree.
  const cap = Math.min(w, h) / 2;
  return raw.map((v) => Math.max(0, Math.min(cap, v * scale))) as CornerRadii;
}

export function uniformRadius(radii: CornerRadii): number | null {
  return radii.every((v) => v === radii[0]) ? radii[0] : null;
}

/** Konva's `cornerRadius` accepts a number or [tl, tr, br, bl]. */
export function konvaCornerRadius(
  layer: Pick<ShapeLayer, 'cornerRadius' | 'cornerRadii' | 'w' | 'h'>,
): number | CornerRadii {
  const radii = layerCornerRadii(layer);
  return uniformRadius(radii) ?? radii;
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

/** SVG path for a rect with independent corner radii, origin at (0, 0). */
export function roundedRectPath(
  w: number,
  h: number,
  radii: CornerRadii,
): string {
  const [tl, tr, br, bl] = radii;
  return [
    `M${round(tl)} 0`,
    `H${round(w - tr)}`,
    tr ? `A${round(tr)} ${round(tr)} 0 0 1 ${round(w)} ${round(tr)}` : '',
    `V${round(h - br)}`,
    br ? `A${round(br)} ${round(br)} 0 0 1 ${round(w - br)} ${round(h)}` : '',
    `H${round(bl)}`,
    bl ? `A${round(bl)} ${round(bl)} 0 0 1 0 ${round(h - bl)}` : '',
    `V${round(tl)}`,
    tl ? `A${round(tl)} ${round(tl)} 0 0 1 ${round(tl)} 0` : '',
    'Z',
  ]
    .filter(Boolean)
    .join(' ');
}

function unitPolygon(spec: PolygonSpec) {
  const sides = Math.round(
    Math.min(POLYGON_SIDES.max, Math.max(POLYGON_SIDES.min, spec.sides)),
  );
  const star = spec.kind === 'star';
  const inner = Math.min(
    STAR_INNER.max,
    Math.max(STAR_INNER.min, spec.innerRatio ?? DEFAULT_STAR_INNER),
  );
  const count = star ? sides * 2 : sides;
  const unit: [number, number][] = [];
  for (let i = 0; i < count; i += 1) {
    const radius = star && i % 2 === 1 ? inner : 1;
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    unit.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }
  const xs = unit.map((p) => p[0]);
  const ys = unit.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    unit,
    minX,
    minY,
    spanX: Math.max(...xs) - minX || 1,
    spanY: Math.max(...ys) - minY || 1,
  };
}

/** Width/height ratio at which the fitted shape is undistorted (regular).
 * Shift-drawing locks to this rather than 1:1. */
export function polygonAspect(spec: PolygonSpec): number {
  const { spanX, spanY } = unitPolygon(spec);
  return spanX / spanY;
}

/**
 * Points for a parametric polygon or star, starting at the top and fitted to
 * the w×h box. Fitting is a linear map of a fixed unit shape, so resizing the
 * layer (which scales `points`) gives exactly what regenerating would — the
 * sides and star depth stay editable after any resize.
 */
export function parametricPolygonPoints(
  spec: PolygonSpec,
  w: number,
  h: number,
): number[] {
  const { unit, minX, minY, spanX, spanY } = unitPolygon(spec);
  return unit.flatMap(([x, y]) => [
    round(((x - minX) / spanX) * w),
    round(((y - minY) / spanY) * h),
  ]);
}

/** Where each corner-radius handle sits in layer space: (r, r) in from its
 * corner, but never closer than `minInset` so a square corner stays grabbable. */
export function cornerHandlePositions(
  w: number,
  h: number,
  radii: CornerRadii,
  minInset: number,
): { x: number; y: number }[] {
  const cap = Math.max(0, Math.min(w, h) / 2);
  const d = radii.map((r) => Math.min(cap, Math.max(r, minInset)));
  return [
    { x: d[0], y: d[0] },
    { x: w - d[1], y: d[1] },
    { x: w - d[2], y: h - d[2] },
    { x: d[3], y: h - d[3] },
  ];
}

/** Radius for corner `index` when its handle is dragged to `p` (layer space). */
export function radiusFromHandle(
  index: number,
  p: { x: number; y: number },
  w: number,
  h: number,
): number {
  const dx = index === 0 || index === 3 ? p.x : w - p.x;
  const dy = index === 0 || index === 1 ? p.y : h - p.y;
  const r = (dx + dy) / 2;
  return Math.round(Math.max(0, Math.min(Math.min(w, h) / 2, r)));
}

/** Star depth handle: the first inner vertex. */
export function starDepthHandle(spec: PolygonSpec, w: number, h: number) {
  const pts = parametricPolygonPoints(spec, w, h);
  return { x: pts[2], y: pts[3] };
}

/** Inner ratio when the depth handle is dragged to `p` (layer space): the
 * pointer projected onto the first inner spoke of the unit star. */
export function innerRatioFromHandle(
  spec: PolygonSpec,
  p: { x: number; y: number },
  w: number,
  h: number,
): number {
  const { minX, minY, spanX, spanY } = unitPolygon(spec);
  const ux = (p.x / (w || 1)) * spanX + minX;
  const uy = (p.y / (h || 1)) * spanY + minY;
  const sides = Math.round(spec.sides);
  const angle = -Math.PI / 2 + Math.PI / sides;
  const ratio = ux * Math.cos(angle) + uy * Math.sin(angle);
  const clamped = Math.min(STAR_INNER.max, Math.max(STAR_INNER.min, ratio));
  return Math.round(clamped * 100) / 100;
}
