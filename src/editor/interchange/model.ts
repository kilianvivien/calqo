import type { FigPackage } from '@/editor/figma/archive';
import type {
  CalqoArtboard,
  CalqoProject,
  BlendMode,
  Fill,
  PathSegment,
  StackEffect,
  StrokeStyle,
} from '@/lib/schema';
import { contours, flatten, pathBox, pathData } from '@/editor/paths/geometry';
import { combinePaths } from '@/editor/paths/combine';

/**
 * Artwork in between two formats. Readers turn a file into these nodes, and
 * `toLayers` turns the nodes into Calqo layers. The PDF writer draws the same
 * nodes. All geometry is in page pixels, with the origin at the top left.
 */

export type Matrix = readonly [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Applies `b` first, then `a`. */
export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
export function apply(m: Matrix, x: number, y: number) {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}
export const determinant = (m: Matrix) => m[0] * m[3] - m[1] * m[2];

/** Scale and rotation when the axes stay perpendicular and unmirrored, which
 * is what a Calqo box can express. */
export function decompose(m: Matrix) {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  if (!(sx > 1e-9 && sy > 1e-9)) return null;
  if (Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-3 * sx * sy) return null;
  if (determinant(m) < 0) return null;
  const rotation = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  return { sx, sy, rotation: Math.abs(rotation) < 1e-4 ? 0 : rotation };
}

export function transformPath(nodes: PathSegment[], m: Matrix): PathSegment[] {
  const vector = (x = 0, y = 0) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
  return nodes.map((node) => {
    const [inX, inY] = vector(node.inX, node.inY);
    const [outX, outY] = vector(node.outX, node.outY);
    return { ...node, ...apply(m, node.x, node.y), inX, inY, outX, outY };
  });
}

/** What happened to an object on its way in or out. */
export type Outcome = 'editable' | 'converted' | 'rasterized' | 'skipped';
export type NoteCode =
  | 'font'
  | 'gradient'
  | 'strokePaint'
  | 'strokeScale'
  | 'textSpacing'
  | 'textSize'
  | 'textPath'
  | 'imagePixels'
  | 'effect'
  | 'mask'
  | 'pattern'
  | 'mesh'
  | 'marker'
  | 'glyphs'
  | 'textTransform'
  | 'appearance'
  | 'missingImage'
  | 'externalLink'
  | 'embeddedHtml'
  | 'tooComplex'
  | 'spotColor'
  | 'overprint'
  | 'colorProfile'
  | 'smartObject'
  | 'adjustment'
  | 'adjustmentLost'
  | 'clipping'
  | 'outsideArtboards'
  | 'colorApproximate'
  | 'merged'
  | 'blendMode'
  | 'layerStyle'
  | 'strokePosition'
  | 'textStyle'
  | 'fillOpacity'
  | 'luminance'
  | 'layout'
  | 'backgroundBlur'
  | 'prototype'
  | 'detached'
  | 'variant'
  | 'remoteComponent'
  | 'layoutGrid'
  | 'unsupported'
  | 'fillLost'
  | 'componentPlain'
  | 'componentNested'
  | 'combined'
  | 'symbolOverride'
  | 'symbolMissing'
  | 'exportRaster'
  | 'exportPixels'
  | 'exportTextPixels'
  | 'exportText'
  | 'exportFont';
export interface DesignNote {
  code: NoteCode;
  outcome: Exclude<Outcome, 'editable'>;
  /** A name from the file, such as a font or a link. */
  detail?: string;
}

export interface Clip {
  nodes: PathSegment[];
  rule: 'nonzero' | 'evenodd';
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Picture = Fetched & { box: Box };
interface Base {
  name: string;
  hidden?: boolean;
  opacity?: number;
  blend?: BlendMode;
  /** Every clip applies. */
  clips?: Clip[];
  /** A picture whose opacity masks the node. */
  matte?: (signal: AbortSignal) => Promise<Picture | null>;
  effects?: StackEffect[];
  /** An outline around the text or shape, behind it. */
  halo?: { color: string; width: number };
  notes?: DesignNote[];
}
export interface TextStyle {
  family: string;
  /** Pixels before the node's matrix. */
  size: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  color: string;
  letterSpacing: number;
}
export interface TextLine {
  /** Baseline position, before the node's matrix. */
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  runs: { text: string; style: TextStyle }[];
}
export type Fetched = { blob: Blob; width: number; height: number };
export type DesignNode =
  | (Base & {
      kind: 'group';
      children: DesignNode[];
      /** Children blend with each other only. */
      isolated?: boolean;
      /** Keep the group even when it changes nothing. */
      keep?: boolean;
    })
  | (Base & {
      kind: 'path';
      nodes: PathSegment[];
      rule: 'nonzero' | 'evenodd';
      fill: Exclude<Fill, { type: 'image' | 'pattern' }> | null;
      stroke?: StrokeStyle;
    })
  | (Base & {
      kind: 'text';
      matrix: Matrix;
      lines: TextLine[];
      /** Text that wraps in a frame, before the matrix. */
      frame?: Box & { leading: number };
      justify?: boolean;
      stroke?: StrokeStyle;
    })
  | (Base & {
      kind: 'image';
      /** Maps the picture's pixel box to the page. */
      matrix: Matrix;
      width: number;
      height: number;
      /** Null when the file links to an image it does not contain. */
      load: ((signal: AbortSignal) => Promise<Blob>) | null;
      link?: string;
    })
  /** Something Calqo cannot edit, drawn as it looked. */
  | (Base & {
      kind: 'picture';
      load: (signal: AbortSignal) => Promise<Picture | null>;
      /** Other objects that are now part of the picture. */
      merged?: string[];
    });

export interface DesignPage {
  name: string;
  width: number;
  height: number;
  background?: string;
  /** Set when the background was a layer, which stays one when placed. */
  backgroundName?: string;
  nodes: DesignNode[];
  /** About the page rather than one object. */
  notes: DesignNote[];
}

export type DesignFormat = 'svg' | 'pdf' | 'ai' | 'psd' | 'figma' | 'sketch';
export interface DesignSource {
  /** Set for frames from Figma or Sketch. */
  figma?: FigPackage;
  /** The artboard that a page of this file was made from, or became. */
  linked?(project: CalqoProject, index: number): CalqoArtboard | undefined;
  format: DesignFormat;
  name: string;
  /** Sizes in pixels at scale 1. */
  pages: { name: string; width: number; height: number }[];
  /** Set for formats measured in points. */
  points: boolean;
  colors: string[];
  /** The file has no picture of its pages, so previews show Calqo's own
   * result, and there is no appearance to keep. */
  unseen?: boolean;
  /** Only the look can be kept, not the layers. */
  flat?: boolean;
  /** Colors have to change, which the user must agree to. */
  consent?: { code: 'convert' | 'approximate'; detail: string };
  read(
    page: number,
    options: { appearance: boolean; scale: number; signal: AbortSignal },
  ): Promise<DesignPage>;
  thumbnail(page: number, edge: number, signal: AbortSignal): Promise<Blob>;
  close(): void;
}

export type ReadErrorCode =
  | 'unknown'
  | 'damaged'
  | 'encrypted'
  | 'tooLarge'
  | 'needsDesktop'
  | 'tooComplex'
  | 'tooSlow'
  | 'aiWithoutPdf'
  | 'eps'
  | 'calqo'
  | 'image'
  | 'newer'
  | 'figmaFile'
  | 'sketchFile'
  | 'sketchVersion'
  | 'colorMode'
  | 'empty';
export class DesignReadError extends Error {
  readonly code: ReadErrorCode;
  constructor(code: ReadErrorCode) {
    super(`Design import: ${code}`);
    this.code = code;
  }
}

export function* walkNodes(nodes: DesignNode[]): Generator<DesignNode> {
  for (const node of nodes) {
    yield node;
    if (node.kind === 'group') yield* walkNodes(node.children);
  }
}

function scaleEffect(fx: StackEffect, scale: number): StackEffect {
  const at = (v: number, most: number) =>
    Math.min(most, Math.max(-most, v * scale));
  return {
    ...fx,
    ...('blur' in fx ? { blur: at(fx.blur, 100) } : {}),
    ...('offsetX' in fx
      ? { offsetX: at(fx.offsetX, 200), offsetY: at(fx.offsetY, 200) }
      : {}),
  } as StackEffect;
}

/** The page at another size, strokes and text included. */
export function scalePage(page: DesignPage, scale: number): DesignPage {
  if (scale === 1) return page;
  const m: Matrix = [scale, 0, 0, scale, 0, 0];
  const resize = (picture: Picture | null) => {
    if (!picture) return null;
    const { x, y, w, h } = picture.box;
    const box = { x: x * scale, y: y * scale, w: w * scale, h: h * scale };
    return { ...picture, box };
  };
  const visit = (node: DesignNode): DesignNode => {
    const { matte } = node;
    const base = {
      ...(node.clips
        ? {
            clips: node.clips.map((clip) => ({
              ...clip,
              nodes: transformPath(clip.nodes, m),
            })),
          }
        : {}),
      ...(matte
        ? { matte: async (signal: AbortSignal) => resize(await matte(signal)) }
        : {}),
      ...(node.effects
        ? { effects: node.effects.map((fx) => scaleEffect(fx, scale)) }
        : {}),
      ...(node.halo
        ? { halo: { ...node.halo, width: node.halo.width * scale } }
        : {}),
    };
    const stroke =
      'stroke' in node && node.stroke
        ? {
            stroke: {
              ...node.stroke,
              width: node.stroke.width * scale,
              ...(node.stroke.dash
                ? { dash: node.stroke.dash.map((n) => n * scale) }
                : {}),
            },
          }
        : {};
    switch (node.kind) {
      case 'group':
        return { ...node, ...base, children: node.children.map(visit) };
      case 'path':
        return {
          ...node,
          ...base,
          ...stroke,
          nodes: transformPath(node.nodes, m),
        };
      case 'text':
        return {
          ...node,
          ...base,
          ...stroke,
          matrix: multiply(m, node.matrix),
        };
      case 'image':
        return { ...node, ...base, matrix: multiply(m, node.matrix) };
      case 'picture':
        return {
          ...node,
          ...base,
          load: async (signal) => resize(await node.load(signal)),
        };
    }
  };
  return {
    ...page,
    width: page.width * scale,
    height: page.height * scale,
    nodes: page.nodes.map(visit),
  };
}

/** Contours Calqo can store: at least two anchors each. */
export function usable(nodes: PathSegment[]): PathSegment[] {
  return flatten(contours(nodes).filter((path) => path.length > 1));
}

/** The rectangle a path draws, if it is one with upright sides. */
export function asRect(nodes: PathSegment[]) {
  const paths = contours(nodes);
  if (paths.length !== 1) return null;
  let path = paths[0];
  const last = path.at(-1)!;
  if (
    path.length === 5 &&
    Math.hypot(last.x - path[0].x, last.y - path[0].y) < 1e-3
  )
    path = path.slice(0, 4);
  if (path.length !== 4) return null;
  if (path.some((n) => n.inX || n.inY || n.outX || n.outY)) return null;
  const straight = path.every((a, i) => {
    const b = path[(i + 1) % 4];
    const flat = Math.abs(a.y - b.y) < 1e-3;
    const upright = Math.abs(a.x - b.x) < 1e-3;
    const next = path[(i + 2) % 4];
    return flat
      ? Math.abs(b.x - next.x) < 1e-3
      : upright && Math.abs(b.y - next.y) < 1e-3;
  });
  if (!straight) return null;
  const xs = path.map((n) => n.x);
  const ys = path.map((n) => n.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function rectPath(x: number, y: number, w: number, h: number) {
  return [
    { x, y, move: true },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h, close: true },
  ] as PathSegment[];
}

/** Whether the first path is an upright rectangle around all of the second. */
export function surrounds(outer: PathSegment[], inner: PathSegment[]) {
  const rect = asRect(outer);
  if (!rect || inner.length < 2) return false;
  const box = pathBox(inner);
  const slack = 1e-2;
  return (
    rect.x <= box.x + slack &&
    rect.y <= box.y + slack &&
    rect.x + rect.w >= box.x + box.w - slack &&
    rect.y + rect.h >= box.y + box.h - slack
  );
}

/** One clip that keeps only what every clip keeps. Null when nothing is left. */
export function mergeClips(clips: Clip[]): Clip | null {
  let result: Clip | undefined;
  for (const clip of clips) {
    if (!result) {
      result = clip;
      continue;
    }
    const a = asRect(result.nodes);
    const b = asRect(clip.nodes);
    if (surrounds(clip.nodes, result.nodes)) continue;
    if (surrounds(result.nodes, clip.nodes)) result = clip;
    else if (a && b) {
      const x = Math.max(a.x, b.x);
      const y = Math.max(a.y, b.y);
      const w = Math.min(a.x + a.w, b.x + b.w) - x;
      const h = Math.min(a.y + a.h, b.y + b.h) - y;
      if (w <= 0 || h <= 0) return null;
      result = { nodes: rectPath(x, y, w, h), rule: 'nonzero' };
    } else {
      const nodes = combinePaths({
        action: 'intersect',
        parts: [result, clip].map((part) => ({
          d: pathData(part.nodes),
          fillRule: part.rule,
        })),
      });
      result = { nodes, rule: 'nonzero' };
    }
    if (result.nodes.length < 2) return null;
  }
  return result && result.nodes.length > 1 ? result : null;
}

type Stop = { offset: number; color: string };
function parseColor(color: string): [number, number, number, number] | null {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [
      n >> 16,
      (n >> 8) & 255,
      n & 255,
      hex[2] ? parseInt(hex[2], 16) / 255 : 1,
    ];
  }
  const rgb =
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+)(%)?)?\s*\)$/i.exec(
      color,
    );
  if (!rgb) return null;
  const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alpha];
}
export function colorParts(color: string) {
  return color === 'transparent' ? ([0, 0, 0, 0] as const) : parseColor(color);
}
function formatColor(r: number, g: number, b: number, a: number): string {
  if (a >= 0.999)
    return `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  return `rgba(${[r, g, b].map((n) => Math.round(n)).join(', ')}, ${Number(a.toFixed(3))})`;
}

let swatch: CanvasRenderingContext2D | null | undefined;
/** A CSS color as `#rrggbb` or `rgba()`, with extra opacity applied. Null when
 * it is not a color. */
export function normalColor(value: string, opacity = 1): string | null {
  let color = value.trim().toLowerCase();
  if (color === 'transparent') return 'transparent';
  const short = /^#([0-9a-f]{3,4})$/.exec(color);
  if (short) color = `#${[...short[1]].map((c) => c + c).join('')}`;
  let parts = parseColor(color);
  if (!parts) {
    if (/[^a-z0-9(),.%\s/+-]/.test(color)) return null;
    // Names, hsl() and percentages: let the browser resolve them.
    swatch ??= document.createElement('canvas').getContext('2d');
    if (!swatch) return null;
    const read = (seed: string) => {
      swatch!.fillStyle = seed;
      swatch!.fillStyle = color;
      return String(swatch!.fillStyle);
    };
    const resolved = read('#000000');
    if (resolved !== read('#ffffff')) return null;
    parts = parseColor(resolved);
  }
  if (!parts) return null;
  return formatColor(parts[0], parts[1], parts[2], parts[3] * opacity);
}

/** The part of a color ramp between two positions, spread over 0 to 1. */
function cutStops(stops: Stop[], from: number, to: number): Stop[] {
  const at = (t: number): string => {
    const next = stops.findIndex((stop) => stop.offset > t);
    if (next === 0) return stops[0].color;
    if (next < 0) return stops.at(-1)!.color;
    const a = stops[next - 1];
    const b = stops[next];
    const p = parseColor(a.color);
    const q = parseColor(b.color);
    if (!p || !q) return a.color;
    const k = (t - a.offset) / (b.offset - a.offset);
    const mix = (i: number) => p[i] + (q[i] - p[i]) * k;
    return formatColor(mix(0), mix(1), mix(2), mix(3));
  };
  const inside = stops
    .filter((stop) => stop.offset > from && stop.offset < to)
    .map((stop) => ({ ...stop, offset: (stop.offset - from) / (to - from) }));
  return [
    { offset: 0, color: at(from) },
    ...inside,
    { offset: 1, color: at(to) },
  ];
}
const ordered = (stops: Stop[]) => {
  let last = 0;
  return stops.map((stop) => {
    last = Math.min(1, Math.max(last, stop.offset));
    return { ...stop, offset: last };
  });
};

/** A linear gradient between two points, for a shape with this box. Calqo runs
 * gradients from edge to edge, so the stops move instead. The result is exact,
 * also when `m` skews the gradient. */
export function linearFill(
  start: { x: number; y: number },
  end: { x: number; y: number },
  m: Matrix,
  stops: Stop[],
  box: { x: number; y: number; w: number; h: number },
): Fill | null {
  const det = determinant(m);
  const length = (end.x - start.x) ** 2 + (end.y - start.y) ** 2;
  const list = ordered(stops);
  if (!list.length || Math.abs(det) < 1e-12) return null;
  if (length < 1e-12) return { type: 'solid', color: list.at(-1)!.color };
  // The gradient's rate of change as a vector, carried through the matrix.
  const gx = (end.x - start.x) / length;
  const gy = (end.y - start.y) / length;
  const dx = (m[3] * gx - m[1] * gy) / det;
  const dy = (m[0] * gy - m[2] * gx) / det;
  const rate = Math.hypot(dx, dy);
  const origin = apply(m, start.x, start.y);
  const middle =
    (box.x + box.w / 2 - origin.x) * dx + (box.y + box.h / 2 - origin.y) * dy;
  const half = (Math.abs(dx) * box.w + Math.abs(dy) * box.h) / 2;
  if (!(half > 0) || !(rate > 0)) return null;
  return {
    type: 'linear',
    angle: Number(((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(4)),
    stops: cutStops(list, middle - half, middle + half),
  };
}

/** A radial gradient. Calqo centers them, so others only come close. */
export function radialFill(
  center: { x: number; y: number },
  radius: number,
  inner: number,
  m: Matrix,
  stops: Stop[],
  box: { x: number; y: number; w: number; h: number },
): { fill: Fill; exact: boolean } | null {
  const list = ordered(stops);
  if (!list.length || !(radius > inner)) return null;
  const c = apply(m, center.x, center.y);
  const scale = Math.sqrt(Math.abs(determinant(m)));
  const reach = Math.max(box.w, box.h) / 2 / scale;
  const near = Math.max(box.w, box.h) * 0.02;
  const shape = decompose(m);
  const exact =
    Math.abs(c.x - box.x - box.w / 2) < near &&
    Math.abs(c.y - box.y - box.h / 2) < near &&
    !!shape &&
    Math.abs(shape.sx - shape.sy) < 0.02 * shape.sx;
  const at = (r: number) => (r - inner) / (radius - inner);
  return {
    fill: { type: 'radial', stops: cutStops(list, at(0), at(reach)) },
    exact,
  };
}

export { pathBox };
