import {
  PAINT_NUMBER_PROPS,
  PAINT_NUMBER_RANGE,
  samePathStructure,
  type CalqoLayer,
  type Easing,
  type Fill,
  type GradientFill,
  type ImageFilters,
  type PaintNumberProp,
  type PaintProp,
  type PaintTrack,
  type PaintValue,
  type PathSegment,
  type ShapeLayer,
} from '@/lib/schema';
import { parseColor } from '@/editor/preflight/color';
import { uniformRadius, layerCornerRadii } from '@/editor/utils/shapeParams';
import { strokeProps } from '@/editor/canvas/shapeStyle';
import {
  drawnDash,
  flatLine,
  outlineLength,
  trimLine,
} from '@/editor/paths/pathLength';
import { chartAt, restingGrowth } from '@/editor/charts/chartLayers';
import { applyEasing } from './easing';
import { shapeOutline } from './morph';
import { withTracking } from './tracking';

/**
 * Animated colors, gradients, corners, outlines, masks, photo adjustments, letter
 * spacing and shapes. Every value is written into a copy of the layer, and the
 * renderer that draws the still layer draws the copy: canvas, video, GIF and
 * HTML cannot disagree about what a value looks like.
 */

export type PaintValues = Partial<Record<PaintProp, PaintValue>>;

/** How a keyframe eases when the document does not say. */
export const DEFAULT_PAINT_EASING: Easing = 'ease-in-out';

type Photo = Extract<PaintNumberProp, `photo-${string}`>;
const PHOTO_PROPS = PAINT_NUMBER_PROPS.filter((prop): prop is Photo =>
  prop.startsWith('photo-'),
);
type PhotoKey = Photo extends `photo-${infer K}` ? K & keyof ImageFilters : never;
const photoKey = (prop: Photo) => prop.slice('photo-'.length) as PhotoKey;

function isGradient(fill: Fill | undefined): fill is GradientFill {
  return fill?.type === 'linear' || fill?.type === 'radial';
}

const OPEN_SHAPES: readonly ShapeLayer['shape'][] = ['line', 'arrow', 'freehand'];
export function isOpenShape(layer: ShapeLayer): boolean {
  return OPEN_SHAPES.includes(layer.shape);
}

/** The value a property has while nothing animates it, or null when this layer
 * does not have the property. */
export function restingPaint(
  layer: CalqoLayer,
  prop: PaintProp,
): PaintValue | null {
  const mask = layer.layerMask;
  switch (prop) {
    case 'blur':
    case 'depth':
      return 0;
    case 'tiltX':
    case 'tiltY':
      return layer.space?.[prop] ?? 0;
    case 'mask-feather':
      return mask ? (mask.feather ?? 0) : null;
    case 'mask-angle':
      return mask?.kind === 'linear' ? mask.angle : null;
    case 'mask-size':
      return mask?.kind === 'radial' ? mask.radius : null;
    case 'corner-radius':
      if (layer.type === 'shape' && layer.shape === 'rect') {
        const radii = layerCornerRadii(layer);
        return uniformRadius(radii) ?? Math.max(...radii);
      }
      return layer.type === 'image' && layer.mask?.shape === 'rounded'
        ? (layer.mask.radius ?? Math.min(layer.w, layer.h) * 0.12)
        : null;
    case 'draw':
      return layer.type === 'shape' &&
        (isOpenShape(layer) || (layer.stroke?.width ?? 0) > 0)
        ? 1
        : null;
    case 'grow':
      return layer.type === 'chart' ? restingGrowth(layer) : null;
    case 'letter-spacing':
      return layer.type === 'text' ? (layer.style.letterSpacing ?? 0) : null;
    case 'color':
      if (layer.type === 'list') return layer.style.color;
      if (layer.type === 'text')
        return !layer.textEffects?.fill
          ? layer.style.color
          : layer.textEffects.fill.type === 'solid'
            ? layer.textEffects.fill.color
            : null;
      return layer.type === 'shape' &&
        !isOpenShape(layer) &&
        layer.fill.type === 'solid'
        ? layer.fill.color
        : null;
    case 'stroke-color':
      if (layer.type === 'shape')
        return isOpenShape(layer)
          ? (layer.stroke?.color ?? '#111827')
          : layer.stroke?.width
            ? layer.stroke.color
            : null;
      return (layer.type === 'text' || layer.type === 'list') &&
        layer.style.stroke?.width
        ? layer.style.stroke.color
        : null;
    case 'gradient': {
      const fill =
        layer.type === 'shape'
          ? layer.fill
          : layer.type === 'text'
            ? layer.textEffects?.fill
            : undefined;
      return isGradient(fill) ? fill : null;
    }
    case 'path':
      return layer.type === 'shape' ? shapeOutline(layer) : null;
    default:
      return layer.type === 'image'
        ? (layer.filters?.[photoKey(prop as Photo)] ?? 0)
        : null;
  }
}

/** These act on the finished picture of the layer, so the compiler adds them to
 * its motion. */
export const movesPicture = (prop: PaintProp): boolean =>
  prop === 'blur' || prop === 'tiltX' || prop === 'tiltY' || prop === 'depth';

export const PAINT_PROPS: readonly PaintProp[] = [
  'color',
  'gradient',
  'stroke-color',
  'draw',
  'grow',
  'corner-radius',
  'path',
  'letter-spacing',
  'mask-angle',
  'mask-size',
  'mask-feather',
  'blur',
  'tiltX',
  'tiltY',
  'depth',
  ...PHOTO_PROPS,
];

/** The properties this layer can animate, in display order. */
export function paintPropsFor(layer: CalqoLayer): PaintProp[] {
  return PAINT_PROPS.filter((prop) => restingPaint(layer, prop) !== null);
}

/** Whether a track fits the layer it is on: the property exists there, and a
 * gradient still has the kind and stops that its keyframes blend. */
export function paintTrackApplies(layer: CalqoLayer, track: PaintTrack): boolean {
  const rest = restingPaint(layer, track.prop);
  if (rest === null) return false;
  if (track.prop !== 'gradient') return true;
  return (rest as GradientFill).type === track.keyframes[0].value.type;
}

export function mixColor(a: string, b: string, share: number): string {
  const from = parseColor(a);
  const to = parseColor(b);
  if (!from || !to) return share < 0.5 ? a : b;
  const at = Math.max(0, Math.min(1, share));
  const alpha = from.a + (to.a - from.a) * at;
  // Weigh by opacity: fading to `transparent` keeps the hue instead of
  // passing through black.
  const channel = (x: number, y: number) =>
    alpha > 0
      ? Math.round((x * from.a * (1 - at) + y * to.a * at) / alpha)
      : Math.round(x);
  const rgb = [
    channel(from.r, to.r),
    channel(from.g, to.g),
    channel(from.b, to.b),
  ];
  if (alpha >= 1)
    return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
  return `rgba(${rgb.join(', ')}, ${Math.round(alpha * 1000) / 1000})`;
}

const mixNumber = (a: number, b: number, share: number) => a + (b - a) * share;

function mixPath(a: PathSegment[], b: PathSegment[], share: number) {
  if (!samePathStructure(a, b)) return share < 0.5 ? a : b;
  const keys = ['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const;
  return a.map((node, i) => {
    const out: PathSegment = { ...node };
    for (const key of keys)
      out[key] = mixNumber(node[key] ?? 0, b[i][key] ?? 0, share);
    return out;
  });
}

/** Blend two values of one property. An easing may overshoot the 0–1 range;
 * numbers follow it as far as the property allows. */
export function mixPaint(
  prop: PaintProp,
  a: PaintValue,
  b: PaintValue,
  share: number,
): PaintValue {
  if (typeof a === 'number' && typeof b === 'number') {
    const { min, max } = PAINT_NUMBER_RANGE[prop as PaintNumberProp];
    return Math.max(min, Math.min(max, mixNumber(a, b, share)));
  }
  if (typeof a === 'string' && typeof b === 'string')
    return mixColor(a, b, share);
  if (Array.isArray(a) && Array.isArray(b)) return mixPath(a, b, share);
  const from = a as GradientFill;
  const to = b as GradientFill;
  if (from.type !== to.type || from.stops.length !== to.stops.length)
    return share < 0.5 ? a : b;
  const stops = from.stops.map((stop, i) => ({
    ...stop,
    color: mixColor(stop.color, to.stops[i].color, share),
    offset: Math.max(
      0,
      Math.min(1, mixNumber(stop.offset, to.stops[i].offset, share)),
    ),
  }));
  return from.type === 'linear' && to.type === 'linear'
    ? { ...from, angle: mixNumber(from.angle, to.angle, share), stops }
    : { ...from, stops };
}

/** Value of one track at `t`, a share of the scene. The first and last values
 * hold outside the keyframes. */
export function paintTrackValue(track: PaintTrack, t: number): PaintValue {
  const { prop, keyframes } = track;
  if (t <= keyframes[0].t) return keyframes[0].value;
  const next = keyframes.findIndex((k) => k.t >= t);
  if (next < 0) return keyframes[keyframes.length - 1].value;
  const a = keyframes[next - 1];
  const b = keyframes[next];
  return mixPaint(
    prop,
    a.value,
    b.value,
    applyEasing(b.easing ?? DEFAULT_PAINT_EASING, (t - a.t) / (b.t - a.t)),
  );
}

export function paintValuesAt(tracks: PaintTrack[], t: number): PaintValues {
  const values: PaintValues = {};
  for (const track of tracks) values[track.prop] = paintTrackValue(track, t);
  return values;
}

/** Whether two sets of values draw the same picture. */
export function samePaint(a: PaintValues | undefined, b: PaintValues): boolean {
  return !!a && JSON.stringify(a) === JSON.stringify(b);
}

function paintDraw(layer: ShapeLayer, share: number): ShapeLayer {
  if (share >= 1) return layer;
  if (isOpenShape(layer)) {
    if (share <= 0) return { ...layer, visible: false };
    const line = trimLine(
      flatLine(
        layer.points ?? [0, 0, layer.w, layer.h],
        // A pressure stroke is a ribbon through its points, not a curve.
        layer.shape === 'freehand' && !layer.pointWidths
          ? (layer.tension ?? 0.4)
          : 0,
      ),
      share,
      layer.pointWidths,
    );
    return {
      ...layer,
      points: line.points,
      tension: 0,
      ...(line.widths ? { pointWidths: line.widths } : {}),
    };
  }
  if (!layer.stroke) return layer;
  if (share <= 0) return { ...layer, stroke: { ...layer.stroke, width: 0 } };
  const { dashLen, gap, ...stroke } = layer.stroke;
  const own =
    dashLen != null || gap != null
      ? [dashLen ?? stroke.width * 3, gap ?? stroke.width * 2]
      : strokeProps(layer.stroke).dash;
  const total = outlineLength(layer);
  return {
    ...layer,
    stroke: {
      ...stroke,
      style: stroke.style === 'dotted' ? 'dotted' : 'solid',
      dash: drawnDash(total * share, total, own),
    },
  };
}

/** A copy of the layer that shows the given values. Those that move the
 * finished picture are not here. */
export function paintLayer(layer: CalqoLayer, values: PaintValues): CalqoLayer {
  let out: CalqoLayer = { ...layer };
  const number = (prop: PaintNumberProp) => values[prop] as number | undefined;
  const color = values.color as string | undefined;
  const strokeColor = values['stroke-color'] as string | undefined;
  const gradient = values.gradient as GradientFill | undefined;
  const radius = number('corner-radius');

  if (out.layerMask) {
    const mask = { ...out.layerMask };
    const feather = number('mask-feather');
    if (feather !== undefined) mask.feather = feather;
    if (mask.kind === 'linear') mask.angle = number('mask-angle') ?? mask.angle;
    if (mask.kind === 'radial')
      mask.radius = number('mask-size') ?? mask.radius;
    out.layerMask = mask;
  }

  if (out.type === 'shape') {
    if (color !== undefined) out.fill = { type: 'solid', color };
    if (gradient) out.fill = gradient;
    if (strokeColor !== undefined)
      out.stroke = { ...(out.stroke ?? { width: 4 }), color: strokeColor };
    if (radius !== undefined) {
      out.cornerRadius = radius;
      delete out.cornerRadii;
    }
    if (values.path) {
      out.shape = 'path';
      out.pathSegments = values.path as PathSegment[];
      out.fillRule ??= 'nonzero';
    }
    const draw = number('draw');
    if (draw !== undefined) out = paintDraw(out, draw);
  } else if (out.type === 'text' || out.type === 'list') {
    const style = { ...out.style };
    if (strokeColor !== undefined && style.stroke)
      style.stroke = { ...style.stroke, color: strokeColor };
    const fill = gradient ?? (color === undefined ? null : { type: 'solid' as const, color });
    if (out.type === 'text' && out.textEffects?.fill) {
      if (fill) out.textEffects = { ...out.textEffects, fill };
    } else if (color !== undefined) style.color = color;
    const spacing = number('letter-spacing');
    if (spacing !== undefined && out.type === 'text') {
      // Curved text has no line breaks to keep.
      if (out.textEffects?.shape) style.letterSpacing = spacing;
      else out = withTracking(out, spacing - style.letterSpacing);
    }
    out = { ...out, style } as CalqoLayer;
  } else if (out.type === 'chart') {
    const grow = number('grow');
    if (grow !== undefined) out = chartAt(out, grow);
  } else if (out.type === 'image') {
    if (radius !== undefined && out.mask) out.mask = { ...out.mask, radius };
    const filters: ImageFilters = { ...out.filters };
    let changed = false;
    for (const prop of PHOTO_PROPS) {
      const value = number(prop);
      if (value === undefined) continue;
      filters[photoKey(prop)] = value;
      changed = true;
    }
    if (changed) out.filters = filters;
  }
  return out;
}
