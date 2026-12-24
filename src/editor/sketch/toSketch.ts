import type { CalqoArtboard, CalqoProject, PathSegment } from '@/lib/schema';
import type { FigPackage } from '@/editor/figma/archive';
import {
  childrenOf,
  type FigFrame,
  type FigNode,
  type FigPaint,
  type FigSegment,
  type FigShape,
  type FigStroke,
  type FigText,
} from '@/editor/figma/format';
import { canonical, sha256 } from '@/editor/figma/hash';
import { buildPackage } from '@/editor/figma/toFigma';
import {
  apply,
  multiply,
  type DesignNote,
  type Matrix,
} from '@/editor/interchange/model';
import { canvasBlob, canvasOf } from '@/editor/interchange/raster';
import { worst, type ReportEntry } from '@/editor/interchange/toLayers';
import { contours, pathBox } from '@/editor/paths/geometry';
import { parsePath } from '@/editor/paths/operations';
import { writeSketch, type Json } from './archive';
import { WRITTEN_VERSION } from './version';

/**
 * Writes artboards as a Sketch document. The layers come from the Figma writer,
 * which already turned everything that only Calqo has into pictures. The result
 * follows the public schema, which the tests check it against.
 */

type Bytes = Uint8Array<ArrayBuffer>;
const GAP = 100;
const BLENDS = [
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
const WEIGHTS: Record<number, string> = {
  100: 'Thin',
  200: 'ExtraLight',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'SemiBold',
  700: 'Bold',
  800: 'ExtraBold',
  900: 'Black',
};

/** The same ID for the same thing at every export. */
export function uuid(name: string): string {
  const hex = sha256(`calqo-sketch/${name}`).toUpperCase();
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

const round = (value: number) => {
  const short = Number(value.toFixed(10));
  // The schema has no exponents above or signs on zero.
  return Object.is(short, -0) ? 0 : short;
};
const pointAt = (x: number, y: number) =>
  `{${[x, y].map((v) => (Math.abs(round(v)) < 1e-9 ? 0 : round(v))).join(', ')}}`;

const rect = (x: number, y: number, width: number, height: number) => ({
  _class: 'rect',
  constrainProportions: false,
  x: round(x),
  y: round(y),
  width: round(width),
  height: round(height),
});
const context = (opacity = 1, blend = 'normal') => ({
  _class: 'graphicsContextSettings',
  blendMode: Math.max(0, BLENDS.indexOf(blend)),
  opacity,
});
const BLACK = { _class: 'color', red: 0, green: 0, blue: 0, alpha: 1 };
const PLAIN_GRADIENT = {
  _class: 'gradient',
  elipseLength: 0,
  from: '{0.5, 0}',
  gradientType: 0,
  to: '{0.5, 1}',
  stops: [
    { _class: 'gradientStop', position: 0, color: BLACK },
    { _class: 'gradientStop', position: 1, color: BLACK },
  ],
};
const RULER = { _class: 'rulerData', base: 0, guides: [] };

function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c || 1;
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
}

/** Bits that are on are free to change when the parent does. */
function constraint(node: FigNode): number {
  const [across, down] = node.constraints ?? ['scale', 'scale'];
  const bits = (anchor: string, start: number, size: number, end: number) =>
    ({
      start: end,
      center: start | end,
      end: start,
      stretch: size,
      scale: start | size | end,
    })[anchor]!;
  return bits(across, 4, 2, 1) | bits(down, 32, 16, 8);
}

class Writer {
  readonly images = new Map<string, Bytes>();
  readonly notes = new Map<string, DesignNote[]>();
  private readonly pack: FigPackage;
  private readonly variables = new Map<string, Json>();
  private readonly styles = new Map<string, Json>();

  constructor(pack: FigPackage) {
    this.pack = pack;
    for (const { id, name, value } of pack.manifest.variables)
      if (typeof value === 'string')
        this.variables.set(id, {
          _class: 'swatch',
          do_objectID: uuid(`swatch/${id}`),
          name,
          value: { ...this.color(value), swatchID: uuid(`swatch/${id}`) },
        });
  }

  /** Remember what changed, for the layer that a node shows. */
  private note(node: FigNode, note: DesignNote) {
    const id = node.link?.layer;
    if (id) this.notes.set(id, [...(this.notes.get(id) ?? []), note]);
  }

  // --- Style -----------------------------------------------------------------

  private color(hex: string, alpha = 1, variable?: string): Json {
    const at = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
    return {
      _class: 'color',
      red: at(1),
      green: at(3),
      blue: at(5),
      alpha,
      ...(variable && this.variables.has(variable)
        ? { swatchID: uuid(`swatch/${variable}`) }
        : {}),
    };
  }

  private paint(paint: FigPaint): Json {
    if (paint.type === 'solid')
      return {
        fillType: 0,
        color: this.color(paint.color, paint.opacity, paint.variable),
        gradient: PLAIN_GRADIENT,
        contextSettings: context(),
      };
    if (paint.type === 'image') throw new Error('Pictures are fills only.');
    const back = invert(paint.transform);
    const radial = paint.shape !== 'linear';
    const from = radial ? apply(back, 0.5, 0.5) : apply(back, 0, 0.5);
    const to = apply(back, 1, 0.5);
    return {
      fillType: 1,
      color: this.color(paint.stops[0].color),
      contextSettings: context(paint.opacity),
      gradient: {
        _class: 'gradient',
        gradientType: radial ? 1 : 0,
        // Calqo's own radial gradients are circles.
        elipseLength: 0,
        from: pointAt(from.x, from.y),
        to: pointAt(to.x, to.y),
        stops: paint.stops.map(({ offset, color, opacity }) => ({
          _class: 'gradientStop',
          position: offset,
          color: this.color(color, opacity),
        })),
      },
    };
  }

  /** The name of a picture in the archive. */
  private async file(image: string): Promise<string> {
    const { type, width, height } = this.pack.manifest.images[image];
    const bytes = this.pack.images.get(image)!;
    const name = (suffix: string) => `images/${image.slice(0, 40)}.${suffix}`;
    if (type === 'image/png' || type === 'image/jpeg') {
      const path = name(type === 'image/png' ? 'png' : 'jpg');
      this.images.set(path, bytes);
      return path;
    }
    const path = name('png');
    if (!this.images.has(path))
      this.images.set(path, await this.redraw(image, 0, 0, width, height));
    return path;
  }

  private async redraw(
    image: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): Promise<Bytes> {
    const { type } = this.pack.manifest.images[image];
    const bitmap = await createImageBitmap(
      new Blob([this.pack.images.get(image)!], { type }),
    );
    try {
      const canvas = canvasOf(Math.max(1, w), Math.max(1, h));
      canvas
        .getContext('2d')!
        .drawImage(bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas);
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      bitmap.close();
    }
  }

  private async fill(paint: FigPaint, node: FigNode): Promise<Json> {
    const base = {
      _class: 'fill',
      isEnabled: true,
      noiseIndex: 0,
      noiseIntensity: 0,
      patternFillType: 1,
      patternTileScale: 1,
    };
    if (paint.type !== 'image') return { ...base, ...this.paint(paint) };
    let ref: string;
    const t = paint.transform;
    const { width, height } = this.pack.manifest.images[paint.image];
    const whole =
      !t ||
      (Math.abs(t[0] - 1) < 1e-4 &&
        Math.abs(t[3] - 1) < 1e-4 &&
        Math.abs(t[4]) < 1e-4 &&
        Math.abs(t[5]) < 1e-4);
    if (whole) ref = await this.file(paint.image);
    else {
      // Sketch cannot show part of a picture, so the rest is cut off.
      const cut = [t[4] * width, t[5] * height, t[0] * width, t[3] * height];
      const [x, y, w, h] = cut.map(Math.round);
      ref = `images/${sha256(`${paint.image}/${cut.join()}`).slice(0, 40)}.png`;
      if (!this.images.has(ref))
        this.images.set(ref, await this.redraw(paint.image, x, y, w, h));
      this.note(node, { code: 'imagePixels', outcome: 'converted' });
    }
    return {
      ...base,
      fillType: 4,
      color: BLACK,
      gradient: PLAIN_GRADIENT,
      contextSettings: context(paint.opacity),
      patternFillType: { tile: 0, fill: 1, crop: 2, fit: 3 }[paint.fit],
      patternTileScale: paint.scale ?? 1,
      image: {
        _class: 'MSJSONFileReference',
        _ref_class: 'MSImageData',
        _ref: ref,
      },
    };
  }

  private borders(stroke: FigStroke | undefined): Json[] {
    return (stroke?.paints ?? []).flatMap((paint) =>
      paint.type === 'image'
        ? []
        : [
            {
              _class: 'border',
              isEnabled: true,
              position: { center: 0, inside: 1, outside: 2 }[stroke!.align],
              thickness: stroke!.weight,
              ...this.paint(paint),
            },
          ],
    );
  }

  private async style(
    node: FigNode,
    fills: FigPaint[] = [],
    stroke?: FigStroke,
  ): Promise<Json> {
    const shadows: Json[] = [];
    const inner: Json[] = [];
    let blur = 0;
    for (const effect of node.effects ?? []) {
      if (!('x' in effect)) {
        if (effect.type === 'layer-blur') blur += effect.blur / 2;
        continue;
      }
      (effect.type === 'inner-shadow' ? inner : shadows).push({
        _class: effect.type === 'inner-shadow' ? 'innerShadow' : 'shadow',
        isEnabled: true,
        blurRadius: effect.blur,
        color: this.color(effect.color, effect.opacity),
        contextSettings: context(),
        offsetX: effect.x,
        offsetY: effect.y,
        spread: effect.spread ?? 0,
      });
    }
    return {
      _class: 'style',
      do_objectID: uuid(`style/${node.id}`),
      borderOptions: {
        _class: 'borderOptions',
        isEnabled: true,
        dashPattern: stroke?.dash ?? [],
        lineCapStyle: { butt: 0, round: 1, square: 2 }[stroke?.cap ?? 'butt'],
        lineJoinStyle: { miter: 0, round: 1, bevel: 2 }[
          stroke?.join ?? 'miter'
        ],
      },
      borders: this.borders(stroke),
      fills: await Promise.all(fills.map((paint) => this.fill(paint, node))),
      shadows,
      innerShadows: inner,
      blur: {
        _class: 'blur',
        isEnabled: blur > 0,
        center: '{0.5, 0.5}',
        motionAngle: 0,
        radius: blur || 10,
        saturation: 1,
        type: 0,
      },
      colorControls: {
        _class: 'colorControls',
        isEnabled: false,
        brightness: 0,
        contrast: 1,
        hue: 0,
        saturation: 1,
      },
      contextSettings: context(node.opacity ?? 1, node.blend),
      startMarkerType: 0,
      endMarkerType: 0,
      miterLimit: 10,
      windingRule: 0,
    };
  }

  // --- Layers ----------------------------------------------------------------

  /** Sketch keeps the box of a layer before it is turned and mirrored. */
  private placed({ matrix: m, w, h }: Pick<FigNode, 'matrix' | 'w' | 'h'>) {
    const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
    const angle = mirrored ? Math.atan2(m[1], -m[0]) : Math.atan2(m[1], m[0]);
    const center = apply(m, w / 2, h / 2);
    return {
      frame: rect(center.x - w / 2, center.y - h / 2, w, h),
      rotation: round((-angle * 180) / Math.PI),
      isFlippedHorizontal: mirrored,
      isFlippedVertical: false,
    };
  }

  private base(node: FigNode, kind: string, id = node.id): Json {
    return {
      _class: kind,
      do_objectID: uuid(id),
      booleanOperation: -1,
      exportOptions: {
        _class: 'exportOptions',
        exportFormats: [],
        includedLayerIds: [],
        layerOptions: 0,
        shouldTrim: false,
      },
      ...this.placed(node),
      isFixedToViewport: false,
      isLocked: !!node.locked,
      isTemplate: false,
      isVisible: !node.hidden,
      layerListExpandedType: 0,
      name: node.name,
      nameIsFixed: true,
      resizingConstraint: constraint(node),
      resizingType: 0,
      shouldBreakMaskChain: false,
      ...(node.mask
        ? {
            hasClippingMask: true,
            clippingMaskMode: this.outlined(node) ? 0 : 1,
          }
        : {}),
    };
  }

  /** An opaque shape cuts with its outline. Anything else needs its opacity. */
  private outlined(node: FigNode): boolean {
    return (
      node.type === 'shape' &&
      !node.stroke &&
      (node.opacity ?? 1) === 1 &&
      !node.effects?.length &&
      node.fills.some(({ type, opacity }) => type === 'solid' && opacity === 1)
    );
  }

  private curve(nodes: PathSegment[], w: number, h: number): Json[] {
    const at = (x: number, y: number) => pointAt(w ? x / w : 0, h ? y / h : 0);
    return nodes.map((node) => {
      const { x, y, inX = 0, inY = 0, outX = 0, outY = 0 } = node;
      const from = !!(outX || outY);
      const to = !!(inX || inY);
      const smooth = from && to && Math.abs(inX * outY - inY * outX) < 1e-6;
      return {
        _class: 'curvePoint',
        cornerRadius: 0,
        cornerStyle: 0,
        curveFrom: at(x + outX, y + outY),
        curveTo: at(x + inX, y + inY),
        hasCurveFrom: from,
        hasCurveTo: to,
        // Straight, both handles in line, or each on its own.
        curveMode: !from && !to ? 1 : smooth ? 3 : 4,
        point: at(x, y),
      };
    });
  }

  private path(points: Json[], closed: boolean): Json {
    return { edited: true, isClosed: closed, pointRadiusBehaviour: 1, points };
  }

  private box(radii: readonly number[] = [0, 0, 0, 0]): Json {
    const [tl, tr, br, bl] = radii;
    const corner = (x: number, y: number, cornerRadius: number) => ({
      _class: 'curvePoint',
      cornerRadius,
      cornerStyle: 0,
      curveFrom: pointAt(x, y),
      curveTo: pointAt(x, y),
      hasCurveFrom: false,
      hasCurveTo: false,
      curveMode: 1,
      point: pointAt(x, y),
    });
    return {
      ...this.path(
        [
          corner(0, 0, tl),
          corner(1, 0, tr),
          corner(1, 1, br),
          corner(0, 1, bl),
        ],
        true,
      ),
      edited: false,
      fixedRadius: tl === tr && tr === br && br === bl ? tl : 0,
      hasConvertedToNewRoundCorners: true,
      needsConvertionToNewRoundCorners: false,
    };
  }

  private async shape(node: FigShape): Promise<Json> {
    const { geometry, w, h } = node;
    const outlined = node.mask && this.outlined(node);
    const style = await this.style(
      node,
      outlined ? [] : node.fills,
      node.stroke,
    );
    if (geometry.kind === 'rect')
      return {
        ...this.base(node, 'rectangle'),
        ...this.box(geometry.radii),
        style,
      };
    if (geometry.kind === 'ellipse') {
      const k = 0.2761423749;
      return {
        ...this.base(node, 'oval'),
        ...this.path(
          this.curve(
            [
              { x: 0.5, y: 1, inX: -k, outX: k },
              { x: 1, y: 0.5, inY: k, outY: -k },
              { x: 0.5, y: 0, inX: k, outX: -k },
              { x: 0, y: 0.5, inY: -k, outY: k },
            ] as PathSegment[],
            1,
            1,
          ),
          true,
        ),
        edited: false,
        style,
      };
    }
    const [{ rule }] = geometry.paths;
    const windingRule = rule === 'evenodd' ? 1 : 0;
    const paths = geometry.paths
      .flatMap(({ data }) => contours(parsePath(data)))
      .map((nodes) => ({ nodes, closed: !!nodes.at(-1)?.close }));
    const shaped = { ...style, windingRule };
    if (paths.length === 1)
      return {
        ...this.base(node, 'shapePath'),
        ...this.path(this.curve(paths[0].nodes, w, h), paths[0].closed),
        style: shaped,
      };
    const parts = await Promise.all(
      paths.map(async ({ nodes, closed }, i) => {
        const { x, y, w, h, pathSegments } = pathBox(nodes);
        const part: FigNode = {
          id: `${node.id}/${i}`,
          name: 'Path',
          type: 'group',
          matrix: [1, 0, 0, 1, x, y],
          w,
          h,
          children: [],
        };
        return {
          ...this.base(part, 'shapePath'),
          ...this.path(this.curve(pathSegments, 1, 1), closed),
          style: await this.style(part),
        };
      }),
    );
    return {
      ...this.base(node, 'shapeGroup'),
      hasClickThrough: false,
      windingRule,
      style: shaped,
      layers: parts,
    };
  }

  private font({ family, weight, italic, size }: FigSegment): Json {
    const near = Math.min(9, Math.max(1, Math.round(weight / 100))) * 100;
    const face =
      near === 400 && italic
        ? 'Italic'
        : `${WEIGHTS[near]}${italic ? 'Italic' : ''}`;
    return {
      _class: 'fontDescriptor',
      attributes: { name: `${family.replace(/\s+/g, '')}-${face}`, size },
    };
  }

  private letters(segment: FigSegment, node: FigText): Json {
    const paint = segment.fills.at(-1);
    const { leading } = segment;
    return {
      MSAttributedStringFontAttribute: this.font(segment),
      MSAttributedStringColorAttribute:
        paint?.type === 'solid'
          ? this.color(paint.color, paint.opacity, paint.variable)
          : { ...BLACK, alpha: 0 },
      ...(segment.spacing ? { kerning: segment.spacing } : {}),
      paragraphStyle: {
        _class: 'paragraphStyle',
        alignment: { left: 0, right: 1, center: 2, justify: 3 }[node.align],
        ...(leading
          ? { maximumLineHeight: leading, minimumLineHeight: leading }
          : {}),
        ...(node.paragraph ? { paragraphSpacing: node.paragraph } : {}),
      },
      textStyleVerticalAlignmentKey: this.vertical(node),
      ...(segment.decoration === 'underline' ? { underlineStyle: 1 } : {}),
    };
  }

  private vertical = (node: FigText) =>
    ({ top: 0, middle: 1, bottom: 2 })[node.valign ?? 'top'];

  private async text(node: FigText): Promise<Json> {
    const string = node.segments.map((segment) => segment.text).join('');
    const lead = node.segments.reduce((a, b) =>
      b.text.length > a.text.length ? b : a,
    );
    const textStyle = {
      _class: 'textStyle',
      encodedAttributes: this.letters(lead, node),
      verticalAlignment: this.vertical(node),
    };
    const { style: named } = lead;
    const shared =
      named && node.segments.every((s) => s.style?.id === named.id)
        ? uuid(`text-style/${named.id}`)
        : undefined;
    if (shared && !this.styles.has(shared)) {
      const plain: FigText = {
        id: `text-style/${named!.id}`,
        name: named!.name,
        type: 'text',
        matrix: [1, 0, 0, 1, 0, 0],
        w: 0,
        h: 0,
        segments: [],
        align: node.align,
        resize: 'none',
      };
      this.styles.set(shared, {
        _class: 'sharedStyle',
        do_objectID: shared,
        name: named!.name,
        value: { ...(await this.style(plain)), textStyle },
      });
    }
    let location = 0;
    return {
      ...this.base(node, 'text'),
      ...(shared ? { sharedStyleID: shared } : {}),
      attributedString: {
        _class: 'attributedString',
        string,
        attributes: node.segments.map((segment) => {
          const { length } = segment.text;
          const at = location;
          location += length;
          return {
            _class: 'stringAttribute',
            location: at,
            length,
            attributes: this.letters(segment, node),
          };
        }),
      },
      automaticallyDrawOnUnderlyingPath: false,
      dontSynchroniseWithSymbol: false,
      glyphBounds: `{${pointAt(0, 0)}, ${pointAt(node.w, node.h)}}`,
      lineSpacingBehaviour: 2,
      textBehaviour: { both: 0, height: 1, none: 2, truncate: 2 }[node.resize],
      style: { ...(await this.style(node, [], node.stroke)), textStyle },
    };
  }

  private picture(node: Extract<FigNode, { type: 'picture' }>): Promise<Json> {
    return this.file(node.image).then(async (ref) => ({
      ...this.base(node, 'bitmap'),
      clippingMask: '{{0, 0}, {1, 1}}',
      fillReplacesImage: false,
      image: {
        _class: 'MSJSONFileReference',
        _ref_class: 'MSImageData',
        _ref: ref,
      },
      intendedDPI: 72,
      style: await this.style(node),
    }));
  }

  // --- Containers and symbols ------------------------------------------------

  /** The fill of a frame, for containers that have none. */
  private async paper(
    node: FigFrame,
    fills: FigPaint[],
    mask: boolean,
  ): Promise<Json | null> {
    if (!mask && !fills.length && !node.stroke) return null;
    const part = mask ? 'mask' : 'fill';
    const sheet: FigShape = {
      id: `${node.id}/${part}`,
      name: mask ? 'Mask' : 'Background',
      type: 'shape',
      matrix: [1, 0, 0, 1, 0, 0],
      w: node.w,
      h: node.h,
      geometry: { kind: 'rect', radii: node.radii },
      fills: mask ? [{ type: 'solid', color: '#000000', opacity: 1 }] : fills,
      ...(node.stroke && !mask ? { stroke: node.stroke } : {}),
      ...(mask ? { mask: 'vector' as const } : {}),
      ...(mask || !node.effects ? {} : { effects: node.effects }),
      constraints: ['stretch', 'stretch'],
      link: node.link,
    };
    return this.shape(sheet);
  }

  private async layers(nodes: FigNode[]): Promise<Json[]> {
    const out: Json[] = [];
    for (const node of nodes) out.push(await this.write(node));
    return out;
  }

  /** What is in a group or frame, with its own look and edges as layers. */
  private async content(node: FigFrame, fills = node.fills): Promise<Json[]> {
    const paper = await this.paper(node, fills, false);
    const mask = node.clip ? await this.paper(node, [], true) : null;
    if (node.layout) this.note(node, { code: 'layout', outcome: 'converted' });
    return [
      ...(paper ? [paper] : []),
      ...(mask ? [mask] : []),
      ...(await this.layers(node.children)),
    ];
  }

  private async group(node: FigNode): Promise<Json> {
    let holder = node;
    if (node.link?.wrap) {
      // Made to hold a mask, with the size of the artboard until now.
      const [mask] = childrenOf(node);
      const corners = [
        [0, 0],
        [mask.w, 0],
        [0, mask.h],
        [mask.w, mask.h],
      ].map(([x, y]) => apply(mask.matrix, x, y));
      const x = Math.min(...corners.map((p) => p.x));
      const y = Math.min(...corners.map((p) => p.y));
      holder = {
        ...(node as Extract<FigNode, { type: 'group' }>),
        matrix: multiply(node.matrix, [1, 0, 0, 1, x, y]),
        w: Math.max(...corners.map((p) => p.x)) - x,
        h: Math.max(...corners.map((p) => p.y)) - y,
        children: childrenOf(node).map((child) => ({
          ...child,
          matrix: multiply([1, 0, 0, 1, -x, -y], child.matrix),
        })),
      };
    }
    // The shadow of a filled frame belongs to its fill.
    const filled =
      holder.type === 'frame' && (holder.fills.length > 0 || !!holder.stroke);
    const bare = filled ? { ...holder, effects: undefined } : holder;
    if (bare.effects?.some(({ type }) => type === 'layer-blur'))
      this.note(node, { code: 'effect', outcome: 'converted' });
    return {
      ...this.base(holder, 'group'),
      hasClickThrough: false,
      style: await this.style(bare),
      layers:
        holder.type === 'frame'
          ? await this.content(holder)
          : await this.layers(childrenOf(holder)),
    };
  }

  /** The changes that turn a component into this instance, or null when a
   * symbol cannot follow them. */
  private async overrides(node: FigFrame): Promise<Json[] | null> {
    const found = this.pack.manifest.components.find(
      ({ id }) => id === node.component!.id,
    );
    if (found?.node.type !== 'frame') return null;
    const out: Json[] = [];
    const bare = (entry: FigNode): Json => {
      const { id: _, part: __, link: ___, ...rest } = entry as FigFrame;
      return rest as unknown as Json;
    };
    const compare = async (own: FigNode, main: FigNode): Promise<boolean> => {
      const kids = childrenOf(own);
      const parts = childrenOf(main);
      if (own.type !== main.type || kids.length !== parts.length) return false;
      const a = { ...bare(own), children: null };
      const b = { ...bare(main), children: null };
      const name = uuid(main.id);
      if (own.type === 'text' && main.type === 'text') {
        const [mine, theirs] = [own.segments, main.segments];
        const text = mine.map((s) => s.text).join('');
        if (text !== theirs.map((s) => s.text).join('')) {
          if (mine.length !== 1 || theirs.length !== 1) return false;
          out.push({
            _class: 'overrideValue',
            overrideName: `${name}_stringValue`,
            value: text,
          });
          Object.assign(a, { segments: [{ ...mine[0], text: '' }] });
          Object.assign(b, { segments: [{ ...theirs[0], text: '' }] });
        }
        // The box follows the text.
        for (const side of [a, b] as Json[]) {
          if (own.resize === 'both') side.w = null;
          if (own.resize !== 'none') side.h = null;
        }
      }
      if (own.type === 'shape' && main.type === 'shape') {
        const mine = own.fills.at(-1);
        const theirs = main.fills.at(-1);
        if (
          mine?.type === 'image' &&
          theirs?.type === 'image' &&
          mine.image !== theirs.image
        ) {
          const { image, ...left } = mine;
          const { image: _, ...right } = theirs;
          // A cut picture is another file, which an override cannot cut.
          if (canonical(left) !== canonical(right) || mine.fit === 'crop')
            return false;
          out.push({
            _class: 'overrideValue',
            overrideName: `${name}_image`,
            value: {
              _class: 'MSJSONFileReference',
              _ref_class: 'MSImageData',
              _ref: await this.file(image),
            },
          });
          Object.assign(a, { fills: null });
          Object.assign(b, { fills: null });
        }
      }
      if (canonical(a) !== canonical(b)) return false;
      for (const [i, kid] of kids.entries())
        if (!(await compare(kid, parts[i]))) return false;
      return true;
    };
    const { fills, stroke, radii, clip, layout, children, w, h } = node;
    const look = (frame: Partial<FigFrame>) =>
      canonical({
        fills: frame.fills,
        stroke: frame.stroke,
        radii: frame.radii,
        clip: frame.clip,
        layout: frame.layout && { ...frame.layout, width: 0, height: 0 },
        w: frame.w,
        h: frame.h,
      });
    if (
      look({ fills, stroke, radii, clip, layout, w, h }) !== look(found.node) ||
      children.length !== found.node.children.length
    )
      return null;
    for (const [i, child] of children.entries())
      if (!(await compare(child, found.node.children[i]))) return null;
    return out;
  }

  private async write(node: FigNode): Promise<Json> {
    if (node.type === 'text') return this.text(node);
    if (node.type === 'shape') return this.shape(node);
    if (node.type === 'picture') return this.picture(node);
    if (node.type !== 'frame' || !node.component) return this.group(node);
    const overrides = await this.overrides(node);
    if (!overrides) {
      this.note(node, {
        code: 'componentPlain',
        outcome: 'converted',
        detail: node.name,
      });
      return this.group(node);
    }
    return {
      ...this.base(node, 'symbolInstance'),
      horizontalSpacing: 0,
      verticalSpacing: 0,
      overrideValues: overrides,
      scale: 1,
      symbolID: uuid(`symbol/${node.component.id}`),
      style: await this.style(node),
    };
  }

  /** An artboard or a symbol, which is one that can be used again. */
  private async sheet(node: FigFrame, kind: string, x: number): Promise<Json> {
    const [fill] = node.fills;
    const plain =
      node.fills.length === 1 &&
      fill.type === 'solid' &&
      !node.stroke &&
      !node.radii?.some((r) => r > 0) &&
      !node.effects?.length;
    return {
      ...this.base({ ...node, matrix: [1, 0, 0, 1, x, 0] }, kind),
      backgroundColor:
        plain && fill.type === 'solid'
          ? this.color(fill.color, fill.opacity, fill.variable)
          : { _class: 'color', red: 1, green: 1, blue: 1, alpha: 1 },
      hasBackgroundColor: plain,
      includeBackgroundColorInExport: true,
      hasClickThrough: false,
      isFlowHome: false,
      resizesContent: false,
      horizontalRulerData: RULER,
      verticalRulerData: RULER,
      style: await this.style({ ...node, effects: undefined }),
      layers: await this.content(
        // An artboard cuts at its edges anyway.
        kind === 'artboard' ? { ...node, clip: undefined } : node,
        plain ? [] : node.fills,
      ),
    };
  }

  private page(name: string, id: string, layers: Json[]): Json {
    const node: FigNode = {
      id,
      name,
      type: 'group',
      matrix: [1, 0, 0, 1, 0, 0],
      w: 0,
      h: 0,
      children: [],
    };
    return {
      ...this.base(node, 'page'),
      hasClickThrough: true,
      horizontalRulerData: RULER,
      verticalRulerData: RULER,
      layers,
    };
  }

  async save(): Promise<Bytes> {
    const { manifest, renders } = this.pack;
    let x = 0;
    const boards: Json[] = [];
    for (const { node } of manifest.pages) {
      boards.push(await this.sheet(node as FigFrame, 'artboard', x));
      x += node.w + GAP;
    }
    x = 0;
    const symbols: Json[] = [];
    for (const { id, name, node } of manifest.components) {
      if (node.type !== 'frame') continue;
      const before = new Map(this.notes);
      const master = await this.sheet({ ...node, name }, 'symbolMaster', x);
      // Notes are about what is on the artboards.
      this.notes.clear();
      before.forEach((value, key) => this.notes.set(key, value));
      symbols.push({
        ...master,
        symbolID: uuid(`symbol/${id}`),
        allowsOverrides: true,
        includeBackgroundColorInInstance: true,
        overrideProperties: [],
      });
      x += node.w + GAP;
    }
    const pages = [
      this.page(manifest.file.name || 'Page 1', 'page/artboards', boards),
      ...(symbols.length
        ? [this.page('Symbols', 'page/symbols', symbols)]
        : []),
    ];
    const holder = (kind: string, id: string, objects: Json[]) => ({
      _class: kind,
      do_objectID: uuid(id),
      objects,
    });
    const about = {
      commit: 'calqo',
      appVersion: '99',
      build: 1,
      app: 'com.bohemiancoding.sketch3',
      compatibilityVersion: 99,
      version: WRITTEN_VERSION,
      variant: 'NONAPPSTORE',
    };
    return writeSketch(
      {
        meta: {
          ...about,
          autosaved: 0,
          created: about,
          saveHistory: ['NONAPPSTORE.1'],
          pagesAndArtboards: Object.fromEntries(
            pages.map((page) => [
              page.do_objectID,
              {
                name: page.name,
                artboards: Object.fromEntries(
                  (page.layers as Json[]).map((layer) => [
                    layer.do_objectID,
                    { name: layer.name },
                  ]),
                ),
              },
            ]),
          ),
        },
        document: {
          _class: 'document',
          do_objectID: uuid(`document/${manifest.file.id}`),
          assets: {
            _class: 'assetCollection',
            do_objectID: uuid('assets'),
            imageCollection: { _class: 'imageCollection', images: {} },
            colorAssets: [],
            gradientAssets: [],
            images: [],
            colors: [],
            gradients: [],
            exportPresets: [],
          },
          colorSpace: 1,
          currentPageIndex: 0,
          foreignLayerStyles: [],
          foreignSymbols: [],
          foreignTextStyles: [],
          foreignSwatches: [],
          layerStyles: holder('sharedStyleContainer', 'layer-styles', []),
          layerTextStyles: holder('sharedTextStyleContainer', 'text-styles', [
            ...this.styles.values(),
          ]),
          layerSymbols: holder('symbolContainer', 'symbols', []),
          sharedSwatches: holder('swatchContainer', 'swatches', [
            ...this.variables.values(),
          ]),
          fontReferences: [],
          perDocumentLibraries: [],
          pages: pages.map((page) => ({
            _class: 'MSJSONFileReference',
            _ref_class: 'MSImmutablePage',
            _ref: `pages/${page.do_objectID as string}`,
          })),
        },
        pages,
        images: this.images,
      },
      {
        document: { pageListHeight: 85, pageListCollapsed: 0 },
        ...Object.fromEntries(
          pages.map((page) => [
            page.do_objectID,
            { scrollOrigin: '{0, 0}', zoomValue: 1 },
          ]),
        ),
      },
      renders[0],
    );
  }
}

export async function writeSketchFile(
  project: CalqoProject,
  boards: CalqoArtboard[],
  locale: string,
  signal: AbortSignal,
): Promise<{ blob: Blob; entries: ReportEntry[] }> {
  const { pack, entries } = await buildPackage(project, boards, locale, signal);
  const writer = new Writer(pack);
  const bytes = await writer.save();
  signal.throwIfAborted();
  return {
    blob: new Blob([bytes], { type: 'application/zip' }),
    entries: entries.map((entry) => {
      const added = entry.layerId && writer.notes.get(entry.layerId);
      if (!added) return entry;
      const notes = [...entry.notes, ...added];
      return { ...entry, notes, outcome: worst(notes) };
    }),
  };
}
