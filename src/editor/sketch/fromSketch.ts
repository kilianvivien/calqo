import type { PathSegment } from '@/lib/schema';
import type { BlendMode } from '@/lib/schema';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import type { FigPackage } from '@/editor/figma/archive';
import {
  manifestSchema,
  type FigEffect,
  type FigFrame,
  type FigManifest,
  type FigNode,
  type FigPaint,
  type FigSegment,
  type FigStroke,
  type FigText,
} from '@/editor/figma/format';
import { sha256 } from '@/editor/figma/hash';
import { PACKAGE_FORMAT, PACKAGE_VERSION } from '@/editor/figma/version';
import { fontFace } from '@/editor/interchange/fonts';
import {
  apply,
  DesignReadError,
  IDENTITY,
  multiply,
  transformPath,
  type Matrix,
} from '@/editor/interchange/model';
import { combinePaths } from '@/editor/paths/combine';
import { contours, flatten, pathData } from '@/editor/paths/geometry';
import { readImageSize } from '@/lib/utils/imageHeader';
import type { Json, SketchFile } from './archive';

/**
 * Reads a Sketch document as the frames, components and variables that a Figma
 * package holds, so both take the same way to layers.
 *
 * Sources for the format: the public schema for versions 121 to 146
 * (@sketch-hq/sketch-file-format), and fig2sketch by Sketch for later ones.
 * Values are checked one by one, because a file may come from any app.
 */

type Bytes = Uint8Array<ArrayBuffer>;
type Note = NonNullable<FigNode['notes']>[number];

// --- Reading JSON ------------------------------------------------------------

const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {};
const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.map(object) : [];
const number = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const string = (value: unknown): string =>
  typeof value === 'string' ? value : '';
const kind = (value: Json) => string(value._class);
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
/** Points are written as `{0.5, 1}`. */
function point(value: unknown): { x: number; y: number } {
  const [x, y] = (string(value).match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi) ?? [])
    .slice(0, 2)
    .map(Number);
  return { x: number(x), y: number(y) };
}
const enabled = (value: unknown) =>
  list(value).filter((entry) => entry.isEnabled !== false);

const BLENDS: (BlendMode | null)[] = [
  'normal',
  'darken',
  'multiply',
  'color-burn',
  'lighten',
  'screen',
  'color-dodge',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];
const OPERATIONS = ['unite', 'subtract', 'intersect', 'exclude'] as const;
const CONTAINERS = ['artboard', 'symbolMaster', 'group', 'page'];
/** What a group is since frames replaced artboards. */
const FRAME = 1;
const GRAPHIC = 2;

const isFrame = (layer: Json) =>
  kind(layer) === 'artboard' ||
  (kind(layer) === 'group' &&
    [FRAME, GRAPHIC].includes(number(layer.groupBehavior)));

// --- Sizes that follow a symbol ------------------------------------------------

/** What holds a layer in place on one axis when the box around it changes. */
function pins(layer: Json, across: boolean) {
  if (layer.horizontalPins !== undefined || layer.verticalPins !== undefined) {
    const value = number(across ? layer.horizontalPins : layer.verticalPins);
    const sizing = across ? layer.horizontalSizing : layer.verticalSizing;
    return {
      start: !!(value & 1),
      end: !!(value & 4),
      size: number(sizing) < 2 && value !== 5,
    };
  }
  // In older files a bit that is off is something that stays.
  const free = number(layer.resizingConstraint, 63);
  return across
    ? { start: !(free & 4), end: !(free & 1), size: !(free & 2) }
    : { start: !(free & 32), end: !(free & 8), size: !(free & 16) };
}

function stretch(
  at: number,
  size: number,
  before: number,
  after: number,
  { start, end, size: fixed }: ReturnType<typeof pins>,
): [number, number] {
  const ratio = before > 0 ? after / before : 1;
  const right = before - at - size;
  if (fixed) {
    if (start) return [at, size];
    if (end) return [after - right - size, size];
    return [(at + size / 2) * ratio - size / 2, size];
  }
  const left = start ? at : at * ratio;
  const rest = end ? right : right * ratio;
  return [left, Math.max(0, after - left - rest)];
}

/** Lay out what is inside a container that changed its size. */
function resize(layers: Json[], from: Json, w: number, h: number): Json[] {
  const [before, tall] = [number(from.width), number(from.height)];
  if (Math.abs(before - w) < 1e-3 && Math.abs(tall - h) < 1e-3) return layers;
  return layers.map((layer) => {
    const frame = object(layer.frame);
    const [width, height] = [number(frame.width), number(frame.height)];
    const [x, newW] = stretch(
      number(frame.x),
      width,
      before,
      w,
      pins(layer, true),
    );
    const [y, newH] = stretch(
      number(frame.y),
      height,
      tall,
      h,
      pins(layer, false),
    );
    return {
      ...layer,
      frame: { ...frame, x, y, width: newW, height: newH },
      ...(layer.layers && kind(layer) !== 'symbolInstance'
        ? { layers: resize(list(layer.layers), frame, newW, newH) }
        : {}),
    };
  });
}

/** Fields measured in pixels, for an instance that is drawn larger or
 * smaller. Points of a path are shares of its box and stay. */
const PIXELS = new Set([
  'x',
  'y',
  'width',
  'height',
  'thickness',
  'blurRadius',
  'offsetX',
  'offsetY',
  'spread',
  'radius',
  'radii',
  'cornerRadius',
  'fixedRadius',
  'dashPattern',
  'size',
  'kerning',
  'minimumLineHeight',
  'maximumLineHeight',
  'paragraphSpacing',
  'allGuttersGap',
  'leftPadding',
  'topPadding',
  'rightPadding',
  'bottomPadding',
]);
function magnify(value: unknown, by: number, pixels = false): unknown {
  if (typeof value === 'number') return pixels ? value * by : value;
  if (Array.isArray(value))
    return value.map((entry) => magnify(entry, by, pixels));
  if (!value || typeof value !== 'object') return value;
  const fields = value as Json;
  const out: Json = {};
  for (const [name, entry] of Object.entries(fields))
    out[name] = magnify(
      entry,
      by,
      PIXELS.has(name) && !(name === 'radius' && fields._class === 'star'),
    );
  return out;
}

const anchor = ({ start, end, size }: ReturnType<typeof pins>) =>
  size && start
    ? 'start'
    : size && end
      ? 'end'
      : size
        ? 'center'
        : start && end
          ? 'stretch'
          : 'scale';

// --- Paths -------------------------------------------------------------------

/** Corners with a radius become curves, as Sketch draws them. */
function roundCorners(
  nodes: PathSegment[],
  radii: number[],
  closed: boolean,
): PathSegment[] {
  if (!radii.some((r) => r > 0)) return nodes;
  const count = nodes.length;
  return nodes.flatMap((node, i) => {
    const radius = radii[i];
    const end = !closed && (i === 0 || i === count - 1);
    const before = nodes[(i + count - 1) % count];
    const after = nodes[(i + 1) % count];
    const curved =
      node.inX ||
      node.inY ||
      node.outX ||
      node.outY ||
      before.outX ||
      before.outY ||
      after.inX ||
      after.inY;
    if (!(radius > 0) || end || curved || count < 3) return [node];
    const a = { x: before.x - node.x, y: before.y - node.y };
    const b = { x: after.x - node.x, y: after.y - node.y };
    const [la, lb] = [Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)];
    if (la < 1e-6 || lb < 1e-6) return [node];
    const angle = Math.acos(clamp((a.x * b.x + a.y * b.y) / (la * lb), -1, 1));
    const half = Math.tan(angle / 2);
    if (angle < 1e-3 || Math.PI - angle < 1e-3) return [node];
    // Two corners share the edge between them.
    const reach = Math.min(radius / half, la / 2, lb / 2);
    const pull = (4 / 3) * Math.tan((Math.PI - angle) / 4) * reach * half;
    const [ax, ay] = [a.x / la, a.y / la];
    const [bx, by] = [b.x / lb, b.y / lb];
    return [
      {
        x: node.x + ax * reach,
        y: node.y + ay * reach,
        outX: -ax * pull,
        outY: -ay * pull,
      },
      {
        x: node.x + bx * reach,
        y: node.y + by * reach,
        inX: -bx * pull,
        inY: -by * pull,
      },
    ] as PathSegment[];
  });
}

/** Areas for a boolean operation, which has no use for open ends. */
const closeAll = (nodes: PathSegment[]): PathSegment[] =>
  flatten(
    contours(nodes).map((path) => {
      const [first] = path;
      const last = path.at(-1)!;
      if (last.close || path.length < 3) return path;
      const meets = Math.hypot(first.x - last.x, first.y - last.y) < 1e-3;
      const out = meets
        ? [{ ...first, inX: last.inX, inY: last.inY }, ...path.slice(1, -1)]
        : [...path];
      out[out.length - 1] = { ...out.at(-1)!, close: true };
      return out;
    }),
  );

const cornersOf = (layer: Json, points: Json[]): number[] => {
  const own = points.map((p) => Math.max(0, number(p.cornerRadius)));
  if (own.some((r) => r > 0)) return own;
  const { radii } = object(object(layer.style).corners);
  const shared = Array.isArray(radii) ? radii.map((r) => number(r)) : [];
  return points.map((_, i) => Math.max(0, shared[i] ?? shared[0] ?? 0));
};

/** The points of a path. Sketch 47 and older keep them one level deeper. */
const holder = (layer: Json) =>
  layer.points ? layer : object(layer.path ?? layer);

const sizeOf = (layer: Json) => {
  const frame = object(layer.frame);
  return {
    x: number(frame.x),
    y: number(frame.y),
    w: Math.max(0, number(frame.width)),
    h: Math.max(0, number(frame.height)),
  };
};

/** Maps a layer's own box to its parent. Sketch turns against the clock and
 * mirrors after that. */
function matrixOf(layer: Json): Matrix {
  const { x, y, w, h } = sizeOf(layer);
  const angle = (-number(layer.rotation) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const fx = layer.isFlippedHorizontal === true ? -1 : 1;
  const fy = layer.isFlippedVertical === true ? -1 : 1;
  const turn: Matrix = [fx * cos, fy * sin, -fx * sin, fy * cos, 0, 0];
  return multiply(
    [1, 0, 0, 1, x + w / 2, y + h / 2],
    multiply(turn, [1, 0, 0, 1, -w / 2, -h / 2]),
  );
}

const ruleOf = (layer: Json) =>
  number(layer.windingRule ?? object(layer.style).windingRule) === 1
    ? ('evenodd' as const)
    : ('nonzero' as const);

interface Place {
  /** Goes before the ID of every layer inside an instance. */
  prefix: string;
  inside: boolean;
  depth: number;
  overrides: Map<string, unknown>;
  /** The parent arranges its layers in a row or column. */
  flows?: boolean;
}

class Reader {
  readonly images = new Map<string, Bytes>();
  readonly manifest: FigManifest;
  private readonly masters = new Map<string, Json>();
  private readonly remote = new Set<string>();
  private readonly styles = new Map<string, Json>();
  private readonly swatches = new Map<string, Json>();
  private readonly digests = new Map<string, string | null>();
  private readonly used = new Set<string>();
  private readonly wide: boolean;
  private count = 0;
  /** About the page rather than one of its layers. */
  private lost: Note[] = [];

  constructor(
    private readonly file: SketchFile,
    name: string,
  ) {
    const { document } = file;
    this.wide = number(document.colorSpace) === 2;
    this.manifest = {
      format: PACKAGE_FORMAT,
      version: PACKAGE_VERSION,
      from: 'figma',
      created: '',
      file: { id: string(document.do_objectID) || 'sketch', name },
      pages: [],
      components: [],
      variables: [],
      images: {},
    };
    const objects = (value: unknown) => list(object(value).objects);
    for (const style of [
      ...objects(document.layerTextStyles),
      ...objects(document.layerStyles),
      ...list(document.foreignTextStyles).map((s) =>
        object(s.localSharedStyle),
      ),
      ...list(document.foreignLayerStyles).map((s) =>
        object(s.localSharedStyle),
      ),
    ])
      this.styles.set(string(style.do_objectID), style);
    for (const swatch of [
      ...objects(document.sharedSwatches),
      ...list(document.foreignSwatches).map((s) => object(s.localSwatch)),
    ])
      this.swatches.set(string(swatch.do_objectID), swatch);
    for (const foreign of list(document.foreignSymbols)) {
      const master = object(foreign.symbolMaster);
      const id = string(master.symbolID);
      if (!id) continue;
      this.masters.set(id, master);
      this.remote.add(id);
    }
    const visit = (layers: Json[], depth: number) => {
      if (depth > LIMITS.nesting) throw new DesignReadError('tooComplex');
      for (const layer of layers) {
        if (kind(layer) === 'symbolMaster')
          this.masters.set(string(layer.symbolID), layer);
        if (CONTAINERS.includes(kind(layer)))
          visit(list(layer.layers), depth + 1);
      }
    };
    for (const page of file.pages) visit(list(page.layers), 0);
  }

  // --- Color -----------------------------------------------------------------

  private color(value: unknown): { color: string; alpha: number } {
    const { red, green, blue, alpha } = object(value);
    let parts = [red, green, blue].map((part) => clamp(number(part), 0, 1));
    if (this.wide) {
      const [r, g, b] = parts.map((v) =>
        v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
      );
      parts = [
        1.2249 * r - 0.2247 * g,
        -0.042 * r + 1.0419 * g,
        -0.0197 * r - 0.0786 * g + 1.0979 * b,
      ].map((v) => {
        const share = clamp(v, 0, 1);
        return share <= 0.0031308
          ? share * 12.92
          : 1.055 * share ** (1 / 2.4) - 0.055;
      });
    }
    const hex = parts.map((part) =>
      Math.round(part * 255)
        .toString(16)
        .padStart(2, '0'),
    );
    return { color: `#${hex.join('')}`, alpha: clamp(number(alpha, 1), 0, 1) };
  }

  private solid(value: unknown, opacity = 1): FigPaint {
    const { color, alpha } = this.color(value);
    const id = string(object(value).swatchID);
    const swatch = this.swatches.get(id);
    let variable: string | undefined;
    if (swatch && alpha === 1) {
      // A layer can hold an older color than its variable.
      const now = this.color(swatch.value);
      if (now.color === color && now.alpha === 1) {
        variable = id;
        if (!this.manifest.variables.some((entry) => entry.id === id))
          this.manifest.variables.push({
            id,
            name: string(swatch.name).slice(0, 1000),
            value: color,
          });
      }
    }
    return {
      type: 'solid',
      color,
      opacity: alpha * opacity,
      ...(variable ? { variable } : {}),
    };
  }

  private gradient(value: unknown, w: number, h: number, opacity: number) {
    const gradient = object(value);
    const stops = list(gradient.stops)
      .map((stop) => {
        const { color, alpha } = this.color(stop.color);
        return {
          offset: clamp(number(stop.position), 0, 1),
          color,
          opacity: alpha,
        };
      })
      .sort((a, b) => a.offset - b.offset)
      .slice(0, 256);
    if (!stops.length) return null;
    const type = number(gradient.gradientType);
    const from = point(gradient.from);
    const to = point(gradient.to);
    const [wide, tall] = [Math.max(w, 1e-3), Math.max(h, 1e-3)];
    // The gradient's main axis in pixels, and the one across it.
    const main = { x: (to.x - from.x) * wide, y: (to.y - from.y) * tall };
    const ratio = type === 1 ? number(gradient.elipseLength) || 1 : 1;
    const cross = { x: -main.y * ratio, y: main.x * ratio };
    let square: Matrix;
    if (type === 2) square = IDENTITY;
    else {
      // A linear gradient runs along the whole square, a radial one from its
      // middle to its edge.
      const reach = type === 1 ? 2 : 1;
      const [mx, my] = [main.x * reach, main.y * reach];
      const [cx, cy] = [cross.x * reach, cross.y * reach];
      const start = type === 1 ? 0.5 : 0;
      square = [
        mx / wide,
        my / tall,
        cx / wide,
        cy / tall,
        from.x - (mx * start + cx / 2) / wide,
        from.y - (my * start + cy / 2) / tall,
      ];
    }
    const [a, b, c, d, e, f] = square;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9)
      return {
        type: 'solid' as const,
        color: stops.at(-1)!.color,
        opacity: stops.at(-1)!.opacity * opacity,
      };
    return {
      type: 'gradient' as const,
      shape: (['linear', 'radial', 'angular'] as const)[type] ?? 'linear',
      transform: [
        d / det,
        -b / det,
        -c / det,
        a / det,
        (c * f - d * e) / det,
        (b * e - a * f) / det,
      ] as Matrix,
      stops,
      opacity,
    };
  }

  /** The digest of an embedded picture, once it is in the package. */
  private image(value: unknown): string | null {
    const ref = object(value);
    const path = string(ref._ref);
    const inline = string(object(ref.data)._data);
    const key = path || inline;
    if (!key) return null;
    const known = this.digests.get(key);
    if (known !== undefined) return known;
    let bytes: Bytes | undefined;
    if (inline)
      try {
        bytes = Uint8Array.from(atob(inline), (c) => c.charCodeAt(0));
      } catch {
        // Not a picture.
      }
    else
      bytes =
        this.file.images.get(path) ??
        [...this.file.images].find(([name]) =>
          name.startsWith(`${path}.`),
        )?.[1];
    const size = bytes && readImageSize(bytes);
    let digest: string | null = null;
    if (bytes && size) {
      digest = sha256(bytes);
      this.images.set(digest, bytes);
      this.manifest.images[digest] = {
        type:
          bytes[0] === 0x89
            ? 'image/png'
            : bytes[0] === 0xff
              ? 'image/jpeg'
              : bytes[0] === 0x47
                ? 'image/gif'
                : 'image/webp',
        ...size,
      };
    }
    this.digests.set(key, digest);
    return digest;
  }

  private paints(fills: Json[], w: number, h: number, notes: Note[]) {
    const out: FigPaint[] = [];
    for (const fill of fills) {
      const context = object(fill.contextSettings);
      const opacity = clamp(number(context.opacity, 1), 0, 1);
      if (number(context.blendMode))
        notes.push({ code: 'layerStyle', detail: 'fill blend mode' });
      const type = number(fill.fillType);
      if (type === 0) out.push(this.solid(fill.color, opacity));
      else if (type === 1) {
        const paint = this.gradient(fill.gradient, w, h, opacity);
        if (paint) out.push(paint);
      } else if (type === 4) {
        const image = this.image(fill.image);
        if (!image) {
          notes.push({ code: 'missingImage', detail: 'fill' });
          continue;
        }
        const pattern = number(fill.patternFillType);
        out.push({
          type: 'image',
          image,
          opacity,
          ...(pattern === 0
            ? {
                fit: 'tile' as const,
                scale: clamp(number(fill.patternTileScale, 1), 0.001, 1000),
              }
            : pattern === 2
              ? { fit: 'crop' as const, transform: IDENTITY }
              : { fit: pattern === 3 ? ('fit' as const) : ('fill' as const) }),
        });
      } else notes.push({ code: 'fillLost' });
    }
    return out;
  }

  // --- Style -----------------------------------------------------------------

  private stroke(
    style: Json,
    w: number,
    h: number,
    notes: Note[],
  ): FigStroke | undefined {
    const borders = enabled(style.borders).filter(
      (border) => number(border.thickness) > 0,
    );
    if (number(style.startMarkerType) || number(style.endMarkerType))
      notes.push({ code: 'layerStyle', detail: 'arrowheads' });
    const top = borders.at(-1);
    if (!top) return undefined;
    if (borders.length > 1) notes.push({ code: 'fillLost' });
    const options = object(style.borderOptions);
    const dash = (Array.isArray(options.dashPattern) ? options.dashPattern : [])
      .map((value) => Math.max(0, number(value)))
      .slice(0, 64);
    const cap = number(options.lineCapStyle);
    const join = number(options.lineJoinStyle);
    const paints = this.paints([top], w, h, notes);
    if (!paints.length) return undefined;
    return {
      paints,
      weight: number(top.thickness),
      align: (['center', 'inside', 'outside'] as const)[number(top.position)],
      ...(options.isEnabled !== false && dash.some((value) => value > 0)
        ? { dash }
        : {}),
      ...(cap ? { cap: cap === 1 ? 'round' : 'square' } : {}),
      ...(join ? { join: join === 1 ? 'round' : 'bevel' } : {}),
    };
  }

  private effects(style: Json, notes: Note[]): FigEffect[] {
    const out: FigEffect[] = [];
    const shadows = [
      ...enabled(style.shadows).map((shadow) => ({
        shadow,
        inner: shadow.isInnerShadow === true || kind(shadow) === 'innerShadow',
      })),
      ...enabled(style.innerShadows).map((shadow) => ({ shadow, inner: true })),
    ];
    for (const { shadow, inner } of shadows) {
      const { color, alpha } = this.color(shadow.color);
      const spread = number(shadow.spread);
      out.push({
        type: inner ? 'inner-shadow' : 'drop-shadow',
        x: number(shadow.offsetX),
        y: number(shadow.offsetY),
        blur: Math.max(0, number(shadow.blurRadius)),
        ...(spread ? { spread } : {}),
        color,
        opacity:
          alpha *
          clamp(number(object(shadow.contextSettings).opacity, 1), 0, 1),
      });
    }
    const blurs = Array.isArray(style.blurs)
      ? enabled(style.blurs)
      : style.blur && object(style.blur).isEnabled !== false
        ? [object(style.blur)]
        : [];
    for (const blur of blurs) {
      const type = number(blur.type);
      const radius = Math.max(0, number(blur.radius));
      if (!radius) continue;
      if (type === 0 && blur.isProgressive !== true)
        out.push({ type: 'layer-blur', blur: radius * 2 });
      else if (type === 3) out.push({ type: 'background-blur', blur: radius });
      else out.push({ type: 'other', blur: radius });
    }
    const colors = object(style.colorControls);
    if (colors.isEnabled === true)
      notes.push({ code: 'layerStyle', detail: 'color adjustments' });
    return out;
  }

  // --- Layers ----------------------------------------------------------------

  private name(layer: Json) {
    return string(layer.name).slice(0, 1000);
  }

  private base(layer: Json, place: Place, notes: Note[]) {
    if (++this.count > LIMITS.nodes * 10)
      throw new DesignReadError('tooComplex');
    const { w, h } = sizeOf(layer);
    const own = string(layer.do_objectID) || `layer-${this.count}`;
    const style = object(layer.style);
    const context = object(style.contextSettings);
    const blend = number(context.blendMode);
    if (blend > 15)
      notes.push({
        code: 'blendMode',
        detail: blend === 16 ? 'Plus Darker' : 'Plus Lighter',
      });
    const effects = this.effects(style, notes);
    const opacity = clamp(number(context.opacity, 1), 0, 1);
    if (object(layer.flow).destinationArtboardID)
      notes.push({ code: 'prototype' });
    const constraints = [
      anchor(pins(layer, true)),
      anchor(pins(layer, false)),
    ] as [ReturnType<typeof anchor>, ReturnType<typeof anchor>];
    const held =
      layer.horizontalPins !== undefined ||
      number(layer.resizingConstraint, 63) !== 63;
    return {
      id: (place.prefix + own).slice(0, 512),
      name: this.name(layer),
      ...(layer.isVisible === false ? { hidden: true as const } : {}),
      ...(layer.isLocked === true ? { locked: true as const } : {}),
      ...(opacity < 1 ? { opacity } : {}),
      ...(blend > 0
        ? { blend: BLENDS[blend] ?? (blend === 16 ? 'multiply' : 'screen') }
        : {}),
      matrix: matrixOf(layer),
      w,
      h,
      ...(effects.length ? { effects } : {}),
      ...(held && !place.flows ? { constraints } : {}),
      ...(place.flows ? { item: this.item(layer) } : {}),
      // The ID of the same layer in the component.
      ...(place.inside
        ? { part: (place.prefix + own).split('/').slice(1).join('/') }
        : {}),
    };
  }

  private item(layer: Json): NonNullable<FigNode['item']> {
    const sizing = (value: unknown) =>
      (['fixed', 'hug', 'fill'] as const)[number(value)] ?? 'fixed';
    return {
      width: sizing(layer.horizontalSizing),
      height: sizing(layer.verticalSizing),
      ...(object(layer.flexItem).ignoreLayout === true
        ? { absolute: true as const }
        : {}),
    };
  }

  /** The outline of a shape in its own box, with what is inside combined. */
  private outline(
    layer: Json,
    notes: Note[],
    depth = 0,
  ): { nodes: PathSegment[]; rule: 'nonzero' | 'evenodd' } {
    const rule = ruleOf(layer);
    if (depth > LIMITS.nesting) throw new DesignReadError('tooComplex');
    if (kind(layer) !== 'shapeGroup') {
      const { w, h } = sizeOf(layer);
      const from = holder(layer);
      const points = list(from.points);
      const closed = from.isClosed !== false && layer.isClosed !== false;
      if (points.length > LIMITS.segments / 10)
        throw new DesignReadError('tooComplex');
      const straight = points.map((entry): PathSegment => {
        const at = point(entry.point);
        const pull = (has: unknown, value: unknown) => {
          if (has !== true) return { x: 0, y: 0 };
          const to = point(value);
          return { x: (to.x - at.x) * w, y: (to.y - at.y) * h };
        };
        const out = pull(entry.hasCurveFrom, entry.curveFrom);
        const back = pull(entry.hasCurveTo, entry.curveTo);
        return {
          x: at.x * w,
          y: at.y * h,
          inX: back.x,
          inY: back.y,
          outX: out.x,
          outY: out.y,
        };
      });
      const nodes = roundCorners(straight, cornersOf(from, points), closed);
      if (points.some((entry) => number(entry.cornerStyle)))
        notes.push({ code: 'layerStyle', detail: 'corner style' });
      if (nodes.length < 2) return { nodes: [], rule };
      return {
        nodes: nodes.map((node, i) => ({
          ...node,
          ...(i === 0 ? { move: true } : {}),
          ...(closed && i === nodes.length - 1 ? { close: true } : {}),
        })),
        rule,
      };
    }
    /** An operation joins a path to the one before. A path without one stands
     * for itself, and the fill rule decides what is a hole. */
    const parts: { nodes: PathSegment[]; rule: 'nonzero' | 'evenodd' }[] = [];
    let joined = false;
    for (const child of list(layer.layers)) {
      if (child.isVisible === false) continue;
      const part = this.outline(child, notes, depth + 1);
      if (!part.nodes.length) continue;
      const nodes = transformPath(part.nodes, matrixOf(child));
      const action = OPERATIONS[number(child.booleanOperation, -1)];
      const last = parts.at(-1);
      if (!last || !action) {
        parts.push({ nodes, rule: part.rule });
        continue;
      }
      joined = true;
      parts[parts.length - 1] = {
        nodes: combinePaths({
          action,
          parts: [last, { nodes, rule: part.rule }].map((entry) => ({
            d: pathData(closeAll(entry.nodes)),
            fillRule: entry.rule,
          })),
        }),
        rule: 'nonzero',
      };
    }
    if (joined && !depth) notes.push({ code: 'combined' });
    const [only] = parts;
    if (parts.length === 1 && (joined || only.rule === 'evenodd')) return only;
    return {
      nodes: flatten(parts.flatMap(({ nodes }) => contours(nodes))),
      rule,
    };
  }

  private shape(layer: Json, place: Place): FigNode {
    const notes: Note[] = [];
    const base = this.base(layer, place, notes);
    const style = object(layer.style);
    const points = list(holder(layer).points);
    const edited = layer.edited === true;
    let geometry: Extract<FigNode, { type: 'shape' }>['geometry'];
    // Corners by where they are: top left, top right, bottom right, bottom left.
    const corner = (x: number, y: number) =>
      points.findIndex((entry) => {
        const at = point(entry.point);
        return Math.abs(at.x - x) < 1e-6 && Math.abs(at.y - y) < 1e-6;
      });
    const corners = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
    const plain = points.every(
      (entry) =>
        entry.hasCurveFrom !== true &&
        entry.hasCurveTo !== true &&
        !number(entry.cornerStyle),
    );
    if (
      kind(layer) === 'rectangle' &&
      points.length === 4 &&
      plain &&
      !corners.includes(-1)
    ) {
      const found = cornersOf(holder(layer), points);
      const most = Math.min(base.w, base.h) / 2;
      const radii = corners.map((i) => Math.min(found[i], most)) as [
        number,
        number,
        number,
        number,
      ];
      geometry = {
        kind: 'rect',
        ...(radii.some((r) => r > 0) ? { radii } : {}),
      };
    } else if (kind(layer) === 'oval' && !edited)
      geometry = { kind: 'ellipse' };
    else {
      const { nodes, rule } = this.outline(layer, notes);
      geometry = { kind: 'path', paths: [{ rule, data: pathData(nodes) }] };
    }
    const fills = this.paints(enabled(style.fills), base.w, base.h, notes);
    const swap = place.overrides.get(`${string(layer.do_objectID)}_image`);
    if (swap) {
      const image = this.image(swap);
      const at = fills.findIndex((fill) => fill.type === 'image');
      const old = fills[at];
      if (image && old?.type === 'image') fills[at] = { ...old, image };
      else notes.push({ code: 'symbolOverride' });
    }
    const stroke = this.stroke(style, base.w, base.h, notes);
    return this.done(
      {
        ...base,
        type: 'shape',
        geometry,
        fills,
        ...(stroke ? { stroke } : {}),
      },
      notes,
    );
  }

  private bitmap(layer: Json, place: Place): FigNode[] {
    const notes: Note[] = [];
    const base = this.base(layer, place, notes);
    const style = object(layer.style);
    const image = this.image(
      place.overrides.get(`${string(layer.do_objectID)}_image`) || layer.image,
    );
    if (!image) {
      this.lost.push({ code: 'missingImage', detail: base.name });
      return [];
    }
    const over = this.paints(enabled(style.fills), base.w, base.h, notes);
    const stroke = this.stroke(style, base.w, base.h, notes);
    return [
      this.done(
        {
          ...base,
          type: 'shape',
          geometry: { kind: 'rect' },
          fills: [
            ...(layer.fillReplacesImage === true
              ? []
              : [
                  {
                    type: 'image' as const,
                    image,
                    fit: 'crop' as const,
                    transform: IDENTITY,
                    opacity: 1,
                  },
                ]),
            ...over,
          ],
          ...(stroke ? { stroke } : {}),
        },
        notes,
      ),
    ];
  }

  private text(layer: Json, place: Place): FigText {
    const notes: Note[] = [];
    const base = this.base(layer, place, notes);
    const style = object(layer.style);
    const own = string(layer.do_objectID);
    const named = this.styles.get(
      string(place.overrides.get(`${own}_textStyle`)) ||
        string(layer.sharedStyleID),
    );
    const textStyle = object(
      (place.overrides.has(`${own}_textStyle`) &&
        object(named?.value).textStyle) ||
        style.textStyle,
    );
    const shared = object(textStyle.encodedAttributes);
    const content = object(layer.attributedString);
    let text = string(content.string);
    let runs = list(content.attributes);
    const typed = place.overrides.get(`${own}_stringValue`);
    if (typeof typed === 'string') {
      text = typed;
      runs = runs.slice(0, 1);
    }
    if (place.overrides.has(`${own}_textStyle`)) runs = [];
    if (runs.length < 2)
      runs = [
        { location: 0, length: text.length, attributes: runs[0]?.attributes },
      ];
    const paintOver = this.paints(enabled(style.fills), base.w, base.h, notes);
    let paragraph = 0;
    let align = 4;
    const segments: FigSegment[] = [];
    for (const run of runs) {
      const attributes = { ...shared, ...object(run.attributes) };
      const start = clamp(number(run.location), 0, text.length);
      const value = text.slice(start, start + Math.max(0, number(run.length)));
      if (!value && runs.length > 1) continue;
      const font = object(
        object(attributes.MSAttributedStringFontAttribute).attributes,
      );
      const { family, weight, italic } = fontFace(
        string(font.name) || 'Helvetica',
      );
      const lines = object(attributes.paragraphStyle);
      paragraph ||= number(lines.paragraphSpacing);
      if (lines.alignment !== undefined) align = number(lines.alignment, 4);
      const leading = number(lines.maximumLineHeight);
      const spacing = number(attributes.kerning);
      const change = number(
        attributes.MSAttributedStringTextTransformAttribute,
      );
      const color = attributes.MSAttributedStringColorAttribute;
      segments.push({
        text: value,
        family: family.slice(0, 1000),
        weight,
        ...(italic ? { italic: true as const } : {}),
        size: clamp(number(font.size, 12), 0.01, 10_000),
        ...(spacing ? { spacing } : {}),
        ...(leading > 0 ? { leading } : {}),
        ...(number(attributes.underlineStyle)
          ? { decoration: 'underline' as const }
          : number(attributes.strikethroughStyle)
            ? { decoration: 'strikethrough' as const }
            : {}),
        ...(change === 1
          ? { case: 'upper' as const }
          : change === 2
            ? { case: 'lower' as const }
            : {}),
        // A fill on the layer covers the color of the letters.
        fills: paintOver.length
          ? paintOver
          : [this.solid(color ?? { alpha: 1 })],
        ...(named
          ? {
              style: {
                id: string(named.do_objectID),
                name: string(named.name).slice(0, 1000),
              },
            }
          : {}),
      });
    }
    const stroke = this.stroke(style, base.w, base.h, notes);
    const vertical = number(
      textStyle.verticalAlignment ?? shared.textStyleVerticalAlignmentKey,
    );
    return this.done(
      {
        ...base,
        type: 'text',
        segments,
        align:
          (['left', 'right', 'center', 'justify'] as const)[align] ?? 'left',
        ...(vertical
          ? {
              valign:
                vertical === 1 ? ('middle' as const) : ('bottom' as const),
            }
          : {}),
        resize:
          (['both', 'height', 'none'] as const)[number(layer.textBehaviour)] ??
          'none',
        ...(paragraph > 0 ? { paragraph } : {}),
        ...(stroke ? { stroke } : {}),
      },
      notes,
    );
  }

  // --- Containers ------------------------------------------------------------

  private container(layer: Json, place: Place): FigFrame {
    const notes: Note[] = [];
    const base = this.base(layer, place, notes);
    const style = object(layer.style);
    const type = kind(layer);
    const framed = isFrame(layer) || type === 'symbolMaster';
    let fills: FigPaint[] = [];
    if (framed) {
      if (
        layer.hasBackgroundColor === true &&
        (type !== 'symbolMaster' ||
          layer.includeBackgroundColorInInstance !== false)
      )
        fills = [this.solid(layer.backgroundColor)];
      if (layer.groupBehavior !== undefined)
        fills.push(...this.paints(enabled(style.fills), base.w, base.h, notes));
    } else if (enabled(style.fills).length)
      notes.push({ code: 'layerStyle', detail: 'tint' });
    const stroke = framed
      ? this.stroke(style, base.w, base.h, notes)
      : undefined;
    const { radii: listed } = object(style.corners);
    const round = (Array.isArray(listed) ? listed : []).map((r) =>
      Math.max(0, number(r)),
    );
    const radii = [0, 1, 2, 3].map((i) => round[i] ?? round[0] ?? 0) as [
      number,
      number,
      number,
      number,
    ];
    const clipping = number(layer.clippingBehavior);
    if (object(layer.layout).isEnabled === true)
      notes.push({ code: 'layoutGrid' });
    const layout = this.layout(layer, notes);
    const children = this.inside(list(layer.layers), {
      ...place,
      depth: place.depth + 1,
      flows: !!layout,
    });
    if (layout) {
      // Files differ in the order of a stack, but the places are always right.
      const at = layout.direction === 'vertical' ? 5 : 4;
      children.sort((a, b) =>
        a.item?.absolute || b.item?.absolute ? 0 : a.matrix[at] - b.matrix[at],
      );
    }
    return this.done(
      {
        ...base,
        type: 'frame',
        fills,
        ...(stroke ? { stroke } : {}),
        ...(framed && radii.some((r) => r > 0) ? { radii } : {}),
        ...(clipping === 1 || (clipping === 0 && isFrame(layer))
          ? { clip: true as const }
          : {}),
        ...(layout ? { layout } : {}),
        children,
      },
      notes,
    );
  }

  private layout(layer: Json, notes: Note[]): FigFrame['layout'] {
    const flex = object(layer.groupLayout);
    if (kind(flex) === 'MSImmutableInferredGroupLayout') {
      notes.push({ code: 'layoutGrid' });
      return undefined;
    }
    if (kind(flex) !== 'MSImmutableFlexGroupLayout') return undefined;
    const space = (value: unknown) => Math.max(0, number(value));
    const sizing = (value: unknown) =>
      (['fixed', 'hug', 'fill'] as const)[number(value)] ?? 'fixed';
    return {
      direction:
        flex.wrappingEnabled === true
          ? 'wrap'
          : number(flex.flexDirection) === 1
            ? 'vertical'
            : 'horizontal',
      gap: number(flex.allGuttersGap),
      padding: [
        space(layer.topPadding),
        space(layer.rightPadding),
        space(layer.bottomPadding),
        space(layer.leftPadding),
      ],
      align:
        (['start', 'center', 'end'] as const)[number(flex.alignItems)] ??
        'start',
      justify:
        (['start', 'center', 'end'] as const)[number(flex.justifyContent)] ??
        'between',
      width: sizing(layer.horizontalSizing),
      height: sizing(layer.verticalSizing),
    };
  }

  /** A symbol with the changes that this instance makes to it. */
  private instance(layer: Json, place: Place): FigNode[] {
    const notes: Note[] = [];
    const own = string(layer.do_objectID);
    const swapped = place.overrides.get(`${own}_symbolID`);
    // An empty symbol hides the instance.
    if (swapped === '') return [];
    const id = string(swapped) || string(layer.symbolID);
    const master = this.masters.get(id);
    if (!master) {
      this.lost.push({ code: 'symbolMissing', detail: this.name(layer) });
      return [];
    }
    if (place.depth > LIMITS.nesting) throw new DesignReadError('tooComplex');
    this.used.add(id);
    if (this.remote.has(id)) notes.push({ code: 'remoteComponent' });
    const base = this.base(layer, place, notes);
    const overrides = new Map<string, unknown>();
    // Changes made here come first, those from an instance around this one last.
    for (const { overrideName, value } of list(layer.overrideValues))
      overrides.set(string(overrideName), value);
    for (const [name, value] of place.overrides)
      if (name.startsWith(`${own}/`))
        overrides.set(name.slice(own.length + 1), value);
    if (
      [...overrides.keys()].some(
        (name) =>
          !name.includes('/') &&
          !/_(?:stringValue|image|symbolID|textStyle)$/.test(name),
      )
    )
      notes.push({ code: 'symbolOverride' });
    const scale = number(layer.scale, 1) || 1;
    const inner = `${place.prefix}${own}/`;
    const layers = resize(
      list(master.layers),
      object(master.frame),
      base.w / scale,
      base.h / scale,
    );
    const scaled =
      scale === 1 ? layers : (magnify(layers, scale) as typeof layers);
    const shell = this.container(
      {
        ...(scale === 1 ? master : (magnify(master, scale) as Json)),
        frame: layer.frame,
        layers: scaled,
        flow: undefined,
      },
      {
        prefix: inner,
        inside: true,
        depth: place.depth + 1,
        overrides,
      },
    );
    // Its own style goes on top of the symbol's.
    const { part: _, ...look } = shell;
    return [
      this.done(
        {
          ...look,
          item: undefined,
          constraints: undefined,
          hidden: undefined,
          locked: undefined,
          ...base,
          effects:
            base.effects || shell.effects
              ? [...(shell.effects ?? []), ...(base.effects ?? [])]
              : undefined,
          component: { id },
        },
        [...(shell.notes ?? []), ...notes],
      ),
    ];
  }

  private done<T extends FigNode>(node: T, notes: Note[]): T {
    const seen = new Set<string>();
    const kept = notes.filter(({ code, detail }) => {
      const key = `${code}:${detail}`;
      return !seen.has(key) && seen.add(key);
    });
    const { notes: _, ...rest } = node;
    return {
      ...rest,
      ...(kept.length ? { notes: kept.slice(0, 16) } : {}),
    } as T;
  }

  private layer(layer: Json, place: Place): FigNode[] {
    if (place.depth > LIMITS.nesting) throw new DesignReadError('tooComplex');
    const shown = place.overrides.get(`${string(layer.do_objectID)}_isVisible`);
    if (shown === false) return [];
    const swap = place.overrides.get(`${string(layer.do_objectID)}_layerStyle`);
    const style = swap && object(this.styles.get(string(swap))).value;
    const used = style ? { ...layer, style } : layer;
    switch (kind(layer)) {
      case 'text':
        return [this.text(used, place)];
      case 'bitmap':
        return this.bitmap(used, place);
      case 'symbolInstance':
        return this.instance(used, place);
      case 'symbolMaster':
        // A symbol among other layers shows itself.
        return this.instance(
          {
            ...layer,
            _class: 'symbolInstance',
            style: undefined,
            overrideValues: [],
          },
          place,
        ).map((node) =>
          node.type === 'frame' && node.component && !place.inside
            ? {
                ...node,
                component: { ...node.component, main: true as const },
              }
            : node,
        );
      case 'group':
      case 'artboard':
        return [this.container(used, place)];
      case 'slice':
        return [];
      case 'MSImmutableHotspotLayer':
        this.lost.push({ code: 'prototype' });
        return [];
      case 'shapeGroup':
      case 'shapePath':
      case 'rectangle':
      case 'oval':
      case 'triangle':
      case 'polygon':
      case 'star':
        return [this.shape(used, place)];
      default:
        this.lost.push({
          code: 'symbolMissing',
          detail: this.name(layer) || kind(layer),
        });
        return [];
    }
  }

  /** Siblings, with a mask in front of what it cuts. */
  private inside(layers: Json[], place: Place): FigNode[] {
    const out: FigNode[] = [];
    /** What the mask in force cuts, from the mask on. */
    let from = -1;
    const end = () => {
      if (from < 0) return;
      // A mask cuts every later sibling, so what it does not cut needs a group
      // that ends it.
      const children = out.splice(from);
      const [mask] = children;
      const { x, y, w, h } = boundsOf(mask);
      out.push({
        id: `${mask.id}#cut`.slice(0, 512),
        ...(mask.part ? { part: `${mask.part}#cut`.slice(0, 512) } : {}),
        name: mask.name,
        type: 'group',
        matrix: [1, 0, 0, 1, x, y],
        w,
        h,
        children: children.map((child) => ({
          ...child,
          matrix: multiply([1, 0, 0, 1, -x, -y], child.matrix),
        })),
      });
      from = -1;
    };
    for (const layer of layers) {
      if (layer.shouldBreakMaskChain === true) end();
      const nodes = this.layer(layer, place);
      const [node] = nodes;
      if (layer.hasClippingMask !== true || !node || node.hidden) {
        out.push(...nodes);
        continue;
      }
      end();
      const alpha = number(layer.clippingMaskMode) === 1;
      const painted =
        ('fills' in node && node.fills.length > 0) ||
        ('stroke' in node && !!node.stroke) ||
        node.type === 'text' ||
        node.type === 'group' ||
        (node.type === 'frame' && node.children.length > 0);
      // An outline mask is also drawn, below what it cuts.
      if (!alpha && painted) out.push(node);
      from = out.length;
      const { effects: _, opacity: __, notes: ___, ...plain } = node;
      out.push({
        ...(plain as FigNode),
        id: `${node.id}#mask`.slice(0, 512),
        ...(node.part ? { part: `${node.part}#mask`.slice(0, 512) } : {}),
        mask: alpha ? 'alpha' : 'vector',
        ...(alpha || !('fills' in node)
          ? {}
          : { fills: [{ type: 'solid', color: '#000000', opacity: 1 }] }),
      } as FigNode);
    }
    // Everything up to the end is cut anyway.
    if (from >= 0 && from + 1 === out.length) out.pop();
    return out;
  }

  // --- Pages -----------------------------------------------------------------

  private frames(): { layer: Json; page: Json }[] {
    const out: { layer: Json; page: Json }[] = [];
    const masters: typeof out = [];
    const loose: typeof out = [];
    for (const page of this.file.pages) {
      const before = out.length;
      const visit = (layers: Json[]) => {
        for (const layer of layers) {
          if (isFrame(layer)) out.push({ layer, page });
          else if (kind(layer) === 'symbolMaster')
            masters.push({ layer, page });
          // Sections hold frames.
          else if (number(layer.groupBehavior) > GRAPHIC)
            visit(list(layer.layers));
        }
      };
      const layers = list(page.layers);
      visit(layers);
      const own = layers.filter(
        (layer) =>
          !isFrame(layer) &&
          kind(layer) !== 'symbolMaster' &&
          kind(layer) !== 'slice' &&
          number(layer.groupBehavior) <= GRAPHIC,
      );
      if (out.length === before && own.length) {
        // A page without frames is one, as large as what is on it.
        const boxes = own.map((layer) => {
          const { w, h } = sizeOf(layer);
          return boundsOf({ matrix: matrixOf(layer), w, h });
        });
        const x = Math.min(...boxes.map((box) => box.x));
        const y = Math.min(...boxes.map((box) => box.y));
        loose.push({
          page,
          layer: {
            _class: 'artboard',
            do_objectID: page.do_objectID,
            name: page.name,
            frame: {
              x: 0,
              y: 0,
              width: Math.max(...boxes.map((box) => box.x + box.w)) - x,
              height: Math.max(...boxes.map((box) => box.y + box.h)) - y,
            },
            layers: own.map((layer) => {
              const frame = object(layer.frame);
              return {
                ...layer,
                frame: {
                  ...frame,
                  x: number(frame.x) - x,
                  y: number(frame.y) - y,
                },
              };
            }),
          },
        });
      }
    }
    if (out.length || loose.length) return [...out, ...loose];
    return masters;
  }

  read(): FigPackage {
    const place: Place = {
      prefix: '',
      inside: false,
      depth: 0,
      overrides: new Map(),
    };
    const frames = this.frames();
    if (!frames.length) throw new DesignReadError('empty');
    if (frames.length > LIMITS.pages) throw new DesignReadError('tooComplex');
    for (const { layer } of frames) {
      this.lost = [];
      const node = this.container(layer, place);
      if (this.wide)
        this.lost.push({ code: 'colorProfile', detail: 'Display P3' });
      const { constraints: _, ...rest } = this.done(node, [
        ...(node.notes ?? []),
        ...this.lost,
      ]);
      this.manifest.pages.push({
        node: { ...rest, matrix: IDENTITY },
        width: clamp(node.w, 0.01, 100_000),
        height: clamp(node.h, 0.01, 100_000),
      });
    }
    // Symbols may use other symbols, which joins them to the list.
    for (const id of this.used) {
      const master = this.masters.get(id)!;
      this.lost = [];
      const node = this.container(
        { ...master, style: { ...object(master.style), shadows: [] } },
        place,
      );
      this.manifest.components.push({
        id,
        name: this.name(master),
        node: { ...node, matrix: IDENTITY, component: { id, main: true } },
      });
    }
    // The same limits and rules as for a file from outside.
    const result = manifestSchema.safeParse(this.manifest);
    if (!result.success) {
      console.error(
        '[Calqo] Sketch document is not valid',
        result.error.issues[0],
      );
      throw new DesignReadError('damaged');
    }
    return {
      manifest: result.data,
      images: this.images,
      renders: result.data.pages.map(() => undefined),
      copies: true,
    };
  }
}

function boundsOf({ matrix, w, h }: { matrix: Matrix; w: number; h: number }) {
  const corners = [
    apply(matrix, 0, 0),
    apply(matrix, w, 0),
    apply(matrix, 0, h),
    apply(matrix, w, h),
  ];
  const x = Math.min(...corners.map((p) => p.x));
  const y = Math.min(...corners.map((p) => p.y));
  return {
    x,
    y,
    w: Math.max(...corners.map((p) => p.x)) - x,
    h: Math.max(...corners.map((p) => p.y)) - y,
  };
}

export const fromSketch = (file: SketchFile, name: string): FigPackage =>
  new Reader(file, name).read();
