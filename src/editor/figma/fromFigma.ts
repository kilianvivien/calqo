import type {
  AutoLayout,
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ComponentDefinition,
  ComponentOverride,
  Fill,
  GroupLayer,
  LayoutItem,
  PathSegment,
  StackEffect,
  StrokeStyle,
  TextLayer,
  TextRun,
  TypographyStyle,
} from '@/lib/schema';
import { COLLECTION_LIMITS, TEXT_RUN_LIMIT } from '@/lib/schema/budgets';
import {
  createInstance,
  partOverride,
  syncInstance,
  type ComponentInstanceLayer,
} from '@/editor/components/components';
import { parsePath } from '@/editor/paths/operations';
import { pathBox } from '@/editor/paths/geometry';
import {
  pickTypography,
  typographyDiff,
} from '@/editor/typography/typographyStyles';
import {
  layerCornerRadii,
  roundedRectPath,
  uniformRadius,
} from '@/editor/utils/shapeParams';
import { flattenLayers } from '@/editor/utils/layers';
import { createId } from '@/lib/utils/ids';
import {
  apply,
  decompose,
  IDENTITY,
  linearFill,
  multiply,
  normalColor,
  radialFill,
  transformPath,
  type Box,
  type DesignNote,
  type Matrix,
} from '@/editor/interchange/model';
import { matrixOf } from '@/editor/interchange/bounds';
import { canvasBlob, canvasOf, drawToBlob } from '@/editor/interchange/raster';
import { fontLine, middleShift } from '@/editor/interchange/textMetrics';
import {
  cover,
  worst,
  type AssetStage,
  type ReportEntry,
} from '@/editor/interchange/toLayers';
import type { FigPackage } from './archive';
import {
  childrenOf,
  type FigFrame,
  type FigLayout,
  type FigNode,
  type FigPage,
  type FigPaint,
  type FigShape,
  type FigStroke,
  type FigText,
} from './format';
import { hashNodes, revisionOf, sha256 } from './hash';
import { hashContent } from './layerHash';

/** Turns the frames of a Figma package into layers. */

/** Where a layer comes from. `node` is the Figma node's ID, with a suffix for a
 * layer that shows only part of it. */
export interface Origin {
  node: string;
  remote: string;
  /** The box of a Figma group follows its layers. */
  loose?: boolean;
  /** What Calqo wrote on the node when it sent it. */
  link?: { layer: string; local: string; remote: string };
  pad?: [number, number, number, number];
}
/** Origin of the artboard itself. */
export const BOARD = '@board';

export interface FigmaBoard {
  name: string;
  source: string;
  revision: string;
  width: number;
  height: number;
  background: CalqoArtboard['background'];
  backgroundVariable?: string;
  layers: CalqoLayer[];
  /** By layer ID, and `BOARD` for the artboard. */
  origins: Map<string, Origin>;
  link?: FigPage['link'];
}
export interface FigmaComponent {
  def: ComponentDefinition;
  source: string;
  remote: string;
  link?: { component: string; local: string; remote: string };
}
export interface FigmaVariable {
  id: string;
  kind: 'color' | 'spacing';
  name: string;
  value: string | number;
  source: string;
  link?: string;
}
export interface FigmaDesign {
  boards: FigmaBoard[];
  components: FigmaComponent[];
  variables: FigmaVariable[];
  styles: TypographyStyle[];
  entries: ReportEntry[];
}

interface Options {
  stage: AssetStage;
  locale: string;
  fonts: Map<string, string>;
  signal: AbortSignal;
  /** Project that receives the design. Its variables and styles are reused. */
  project: CalqoProject | null;
}

interface Place {
  /** Maps the node's parent to the box of the layer that holds it. */
  above: Matrix;
  /** Inside a component, where IDs follow from the node's. */
  parts?: boolean;
  /** Inside an instance: collects the component part of each layer. */
  keys?: Map<string, string>;
  /** Inside a row or column. */
  flows?: boolean;
}

const RESIZE = {
  start: 'start',
  center: 'center',
  end: 'end',
  stretch: 'scale',
  scale: 'scale',
} as const;
/** Notes about something that was left out. */
const LOST = new Set<string>([
  'prototype',
  'layoutGrid',
  'symbolMissing',
  'layerStyle',
  'missingImage',
]);
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

const isPlain = (color: FigPaint): color is FigPaint & { type: 'solid' } =>
  color.type === 'solid' && color.opacity === 1;

class Converter {
  readonly entries: ReportEntry[] = [];
  readonly styles: TypographyStyle[] = [];
  readonly variables = new Map<string, FigmaVariable>();
  readonly components = new Map<string, FigmaComponent>();
  private origins = new Map<string, Origin>();
  private hashes = new Map<string, string>();
  private readonly nodes = new Map<string, FigNode>();
  private readonly assets = new Map<string, Promise<string>>();

  constructor(
    private readonly source: FigPackage,
    private readonly options: Options,
  ) {
    for (const component of source.manifest.components) {
      const visit = (node: FigNode) => {
        this.nodes.set(node.id, node);
        childrenOf(node).forEach(visit);
      };
      visit(component.node);
    }
  }

  private get file() {
    return this.source.manifest.file.id;
  }

  // --- Names, notes and IDs ------------------------------------------------

  /** The component part that a node is, the same at every import. */
  private partId(node: FigNode, role: string): string {
    if (role === '#fill' && node.link?.fill) return node.link.fill.layer;
    const own =
      node.link?.layer ??
      `part_${sha256(`${this.file}/${node.id}`).slice(0, 16)}`;
    return role ? `${own}-${role.slice(1)}` : own;
  }

  private base(node: FigNode, place: Place, role = '', name = node.name) {
    const id = place.parts ? this.partId(node, role) : createId('layer');
    if (place.keys) {
      // The fill and the outline of an instance are parts of the component too,
      // although its frame is not.
      const main = role && node.type === 'frame' && node.component?.id;
      const part = node.part
        ? this.nodes.get(node.part)
        : this.source.manifest.components.find(({ id }) => id === main)?.node;
      if (part) place.keys.set(id, this.partId(part, role));
    }
    if (!place.parts) {
      const { link } = node;
      const remote = this.hashes.get(node.id)!;
      const known =
        role === '#fill'
          ? link?.fill
          : role === ''
            ? link?.layer && link.local
              ? { layer: link.layer, local: link.local }
              : undefined
            : undefined;
      this.origins.set(id, {
        node: node.id + role,
        remote,
        ...(node.type === 'group' ? { loose: true } : {}),
        ...(known && link?.remote
          ? { link: { ...known, remote: link.remote } }
          : {}),
        ...(link?.pad && !role ? { pad: link.pad } : {}),
      });
    }
    return {
      id,
      name: (name || 'Layer').slice(0, 200),
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
    };
  }

  private report(layer: CalqoLayer, notes: DesignNote[]) {
    this.entries.push({
      layerId: layer.id,
      name: layer.name,
      outcome: worst(notes),
      notes,
    });
  }

  private notesOf(node: FigNode): DesignNote[] {
    return (node.notes ?? []).map(({ code, detail }) => ({
      code,
      detail,
      outcome:
        code === 'unsupported'
          ? 'rasterized'
          : LOST.has(code)
            ? 'skipped'
            : 'converted',
    }));
  }

  /** Settings that every kind of layer shares. */
  private settle(layer: CalqoLayer, node: FigNode, notes: DesignNote[]) {
    layer.opacity *= node.opacity ?? 1;
    if (node.hidden) layer.visible = false;
    if (node.locked) layer.locked = true;
    if (node.blend && node.blend !== 'normal') layer.blendMode = node.blend;
    if (layer.type === 'group') {
      const mixes = flattenLayers(layer.children).some(
        (child) => child.blendMode && child.blendMode !== 'normal',
      );
      if (
        (node.blend === 'normal' && mixes) ||
        (layer.opacity < 1 && layer.children.length > 1)
      )
        layer.isolated = true;
    }
    this.place(layer, node);
    const effects = this.effects(node, notes);
    if (effects) layer.effects = { ...layer.effects, ...effects };
  }

  private place(layer: CalqoLayer, node: FigNode) {
    const { constraints, item } = node;
    if (constraints && constraints.some((anchor) => anchor !== 'start'))
      layer.resizeHints = {
        horizontal: RESIZE[constraints[0]],
        vertical: RESIZE[constraints[1]],
        keepAspect: false,
      };
    if (item) layer.layoutItem = item;
  }

  private effects(node: FigNode, notes: DesignNote[]): CalqoLayer['effects'] {
    const stack: StackEffect[] = [];
    let blur = 0;
    for (const fx of node.effects ?? []) {
      if ('x' in fx) {
        if (fx.spread) notes.push({ code: 'effect', outcome: 'converted' });
        stack.push({
          type: fx.type === 'drop-shadow' ? 'dropShadow' : 'innerShadow',
          color: fx.color,
          opacity: fx.opacity,
          offsetX: clamp(fx.x, -200, 200),
          offsetY: clamp(fx.y, -200, 200),
          blur: clamp(fx.blur, 0, 100),
        });
      } else if (fx.type === 'layer-blur') blur += fx.blur / 2;
      else
        notes.push({
          code: fx.type === 'other' ? 'effect' : 'backgroundBlur',
          outcome: 'skipped',
        });
    }
    if (!stack.length && !blur) return undefined;
    return {
      ...(stack.length ? { stack: stack.slice(0, 16) } : {}),
      ...(blur ? { blur } : {}),
    };
  }

  // --- Paint ---------------------------------------------------------------

  private variable(id: string | undefined, value: string | number) {
    if (!id) return undefined;
    const known = this.variables.get(id);
    if (known) return known.value === value ? known.id : undefined;
    const found = this.source.manifest.variables.find((v) => v.id === id);
    if (!found || found.value !== value) return undefined;
    const kind = typeof value === 'string' ? 'color' : 'spacing';
    if (kind === 'spacing' && !(Number(value) >= 0 && Number(value) <= 10_000))
      return undefined;
    const made: FigmaVariable = {
      id: createId('var'),
      kind,
      name: found.name.trim().slice(0, 64) || 'Variable',
      value,
      source: `${this.file}/${id}`,
      ...(found.link ? { link: found.link } : {}),
    };
    this.variables.set(id, made);
    return made.id;
  }

  /** A color or gradient. Images are handled apart. */
  private fill(
    paint: Exclude<FigPaint, { type: 'image' }>,
    box: Box,
    notes: DesignNote[],
  ): Exclude<Fill, { type: 'image' | 'pattern' }> {
    if (paint.type === 'solid')
      return { type: 'solid', color: normalColor(paint.color, paint.opacity)! };
    const stops = paint.stops.map(({ offset, color, opacity }) => ({
      offset,
      color: normalColor(color, opacity * paint.opacity)!,
    }));
    const back = invert(paint.transform);
    const flat = { type: 'solid' as const, color: stops[0].color };
    if (!back || stops.length < 2) return flat;
    const m = multiply([box.w, 0, 0, box.h, box.x, box.y], back);
    if (paint.shape === 'linear')
      return (
        (linearFill(
          { x: 0, y: 0.5 },
          { x: 1, y: 0.5 },
          m,
          stops,
          box,
        ) as Exclude<Fill, { type: 'image' | 'pattern' }> | null) ?? flat
      );
    const made = radialFill({ x: 0.5, y: 0.5 }, 0.5, 0, m, stops, box);
    if (!made?.exact || paint.shape !== 'radial')
      notes.push({ code: 'gradient', outcome: 'converted' });
    return (made?.fill as Exclude<Fill, { type: 'image' | 'pattern' }>) ?? flat;
  }

  private stroke(
    stroke: FigStroke | undefined,
    notes: DesignNote[],
  ): { style: StrokeStyle; variable?: string } | null {
    if (!stroke) return null;
    const width = stroke.sides ? Math.max(...stroke.sides) : stroke.weight;
    const paint = stroke.paints.at(-1);
    if (!paint || !(width > 0)) return null;
    if (stroke.sides && new Set(stroke.sides).size > 1)
      notes.push({ code: 'strokeScale', outcome: 'converted' });
    let color = '#000000';
    if (paint.type === 'solid')
      color = normalColor(paint.color, paint.opacity)!;
    else {
      if (paint.type === 'gradient')
        color = normalColor(
          paint.stops[0].color,
          paint.stops[0].opacity * paint.opacity,
        )!;
      notes.push({ code: 'strokePaint', outcome: 'converted' });
    }
    if (stroke.paints.length > 1)
      notes.push({ code: 'strokePaint', outcome: 'converted' });
    return {
      style: {
        color,
        width,
        ...(stroke.dash?.length ? { dash: stroke.dash } : {}),
        ...(stroke.cap && stroke.cap !== 'butt' ? { cap: stroke.cap } : {}),
        ...(stroke.join && stroke.join !== 'miter'
          ? { join: stroke.join }
          : {}),
      },
      ...(isPlain(paint)
        ? { variable: this.variable(paint.variable, paint.color) }
        : {}),
    };
  }

  private picture(image: string, name: string): Promise<string> {
    let saved = this.assets.get(image);
    if (!saved) {
      saved = (async () => {
        const { type, width, height } = this.source.manifest.images[image];
        const blob = new Blob([this.source.images.get(image)!], { type });
        const asset =
          type === 'image/gif'
            ? await (async () => {
                const still = await drawToBlob(blob, width, height);
                return this.options.stage.add(still.blob, name, width, height);
              })()
            : await this.options.stage.add(blob, name, width, height);
        return asset.id;
      })();
      this.assets.set(image, saved);
    }
    return saved;
  }

  private has(image: string) {
    return Object.hasOwn(this.source.manifest.images, image);
  }

  /** A repeated or turned picture, drawn at the size of its box. */
  private async drawn(
    paint: Extract<FigPaint, { type: 'image' }>,
    box: Box,
    name: string,
  ): Promise<string> {
    const { type, width, height } = this.source.manifest.images[paint.image];
    const bitmap = await createImageBitmap(
      new Blob([this.source.images.get(paint.image)!], { type }),
    );
    try {
      const scale = clamp(4096 / Math.max(box.w, box.h), 0.1, 2);
      const canvas = canvasOf(box.w * scale, box.h * scale);
      const context = canvas.getContext('2d')!;
      context.scale(scale, scale);
      if (paint.fit === 'tile') {
        const w = width * (paint.scale ?? 1);
        const h = height * (paint.scale ?? 1);
        const across = Math.ceil(box.w / w);
        const down = Math.ceil(box.h / h);
        if (across * down > 40_000)
          context.drawImage(bitmap, 0, 0, box.w, box.h);
        else
          for (let i = 0; i < across; i++)
            for (let j = 0; j < down; j++)
              context.drawImage(bitmap, i * w, j * h, w, h);
      } else {
        const back = invert(paint.transform ?? IDENTITY) ?? IDENTITY;
        context.transform(...multiply([box.w, 0, 0, box.h, 0, 0], back));
        context.drawImage(bitmap, 0, 0, 1, 1);
      }
      const size = { width: canvas.width, height: canvas.height };
      const blob = await canvasBlob(canvas);
      const asset = await this.options.stage.add(
        blob,
        name,
        size.width,
        size.height,
      );
      return asset.id;
    } finally {
      bitmap.close();
    }
  }

  // --- Boxes and paths -----------------------------------------------------

  private path(node: FigShape | FigFrame, box: Box): PathSegment[] {
    const { w, h } = box;
    const geometry =
      node.type === 'shape'
        ? node.geometry
        : { kind: 'rect' as const, radii: node.radii };
    if (geometry.kind === 'path') {
      const nodes = geometry.paths.flatMap(({ data }, i) => {
        try {
          const found = parsePath(data);
          return found.map((segment, n) =>
            i && !n ? { ...segment, move: true } : segment,
          );
        } catch {
          return [];
        }
      });
      return nodes;
    }
    if (geometry.kind === 'ellipse')
      return parsePath(
        `M0 ${h / 2}A${w / 2} ${h / 2} 0 0 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 0 1 0 ${h / 2}Z`,
      );
    return parsePath(
      roundedRectPath(
        w,
        h,
        layerCornerRadii({ w, h, cornerRadii: geometry.radii }),
      ),
    );
  }

  /** The shape of a node without paint, and the box its paint is measured in. */
  private outline(
    node: FigShape | FigFrame,
    m: Matrix,
    size: { w: number; h: number },
  ): {
    shape: Omit<
      Extract<CalqoLayer, { type: 'shape' }>,
      'id' | 'name' | 'fill' | 'opacity' | 'visible' | 'locked'
    >;
    box: Box;
  } | null {
    const placed = decompose(m);
    const kind = node.type === 'shape' ? node.geometry.kind : 'rect';
    const full = { x: 0, y: 0, w: size.w, h: size.h };
    if (placed && kind !== 'path' && size.w > 0 && size.h > 0) {
      const radii =
        node.type === 'frame'
          ? node.radii
          : node.geometry.kind === 'rect'
            ? node.geometry.radii
            : undefined;
      const same = radii && uniformRadius(radii);
      return {
        box: full,
        shape: {
          type: 'shape',
          shape: kind === 'ellipse' ? 'ellipse' : 'rect',
          ...apply(m, 0, 0),
          w: size.w,
          h: size.h,
          rotation: placed.rotation,
          ...(radii && radii.some((r) => r > 0)
            ? same === null || same === undefined
              ? { cornerRadii: radii }
              : { cornerRadius: same }
            : {}),
        },
      };
    }
    let nodes = this.path(node, full);
    if (nodes.length < 2 || nodes.length > COLLECTION_LIMITS.pathSegments)
      return null;
    // Mirrored shapes are drawn that way.
    if (!placed) nodes = transformPath(nodes, m);
    const { x, y, w, h, pathSegments } = pathBox(nodes);
    const rule =
      node.type === 'shape' &&
      node.geometry.kind === 'path' &&
      node.geometry.paths[0]?.rule;
    return {
      box: { x: -x, y: -y, w: size.w, h: size.h },
      shape: {
        type: 'shape',
        shape: 'path',
        ...(placed ? apply(m, x, y) : { x, y }),
        w,
        h,
        rotation: placed?.rotation ?? 0,
        pathSegments: pathSegments.map((segment) => ({
          ...segment,
          ...(segment.move ? { move: true } : {}),
        })),
        ...(rule === 'evenodd' ? { fillRule: 'evenodd' as const } : {}),
      },
    };
  }

  /** Every paint of a shape, bottom first. One paint makes one layer. */
  private async paint(
    node: FigShape | FigFrame,
    m: Matrix,
    size: { w: number; h: number },
    place: Place,
    role: string,
    notes: DesignNote[],
  ): Promise<CalqoLayer[]> {
    let inset = 0;
    const line = this.stroke(node.stroke, notes);
    const upright =
      node.type === 'frame' || node.geometry.kind !== 'path' ? node : null;
    if (line && node.stroke!.align !== 'center') {
      const by =
        (node.stroke!.align === 'inside' ? 0.5 : -0.5) * line.style.width;
      if (
        upright &&
        !place.flows &&
        decompose(m) &&
        size.w > 2 * by &&
        size.h > 2 * by
      )
        inset = by;
      else notes.push({ code: 'strokePosition', outcome: 'converted' });
    }
    const fills = node.fills.filter(
      (paint) => paint.type !== 'image' || this.has(paint.image),
    );
    // Paint below a solid color cannot be seen.
    const from = fills.map(isPlain).lastIndexOf(true);
    const shown = fills.slice(Math.max(0, from));
    const layers: CalqoLayer[] = [];
    for (const [i, paint] of (shown.length ? shown : [null]).entries()) {
      const last = i === Math.max(1, shown.length) - 1;
      const by = last && line ? inset : 0;
      const target = by
        ? {
            m: multiply(m, [1, 0, 0, 1, by, by]),
            size: { w: size.w - 2 * by, h: size.h - 2 * by },
            node: withRadii(node, -by),
          }
        : { m, size, node };
      const outline = this.outline(target.node, target.m, target.size);
      if (!outline) return [];
      const { shape, box } = outline;
      const base = this.base(node, place, last ? role : `${role}#${i}`);
      const stroke = last && line ? { stroke: line.style } : {};
      const bound: NonNullable<CalqoLayer['variables']> = {};
      if (last && line?.variable) bound.stroke = line.variable;
      if (paint?.type === 'image') {
        const whole = { x: 0, y: 0, w: shape.w, h: shape.h };
        const t = paint.transform;
        const turned =
          paint.fit === 'crop' &&
          !!t &&
          (Math.abs(t[1]) > 1e-4 ||
            Math.abs(t[2]) > 1e-4 ||
            t[0] <= 0 ||
            t[3] <= 0 ||
            t[4] < -1e-3 ||
            t[5] < -1e-3 ||
            t[0] + t[4] > 1.001 ||
            t[3] + t[5] > 1.001);
        const same = shape.cornerRadii ? null : (shape.cornerRadius ?? 0);
        const boxed = shape.shape !== 'path' && same !== null;
        const crops = paint.fit === 'crop' && !!t;
        const bake = paint.fit === 'tile' || turned || (!boxed && crops);
        if (bake) notes.push({ code: 'imagePixels', outcome: 'converted' });
        const assetId = bake
          ? await this.drawn(paint, whole, node.name)
          : await this.picture(paint.image, node.name);
        const fit = bake
          ? 'stretch'
          : paint.fit === 'fit'
            ? 'contain'
            : paint.fit === 'fill'
              ? 'cover'
              : 'stretch';
        if (boxed && !(last && line)) {
          const source = this.source.manifest.images[paint.image];
          const { x, y, w, h, rotation } = shape;
          layers.push({
            ...base,
            type: 'image',
            x,
            y,
            w,
            h,
            rotation,
            assetId,
            fit,
            opacity: paint.opacity,
            ...(crops && !bake
              ? {
                  crop: {
                    x: t[4] * source.width,
                    y: t[5] * source.height,
                    w: t[0] * source.width,
                    h: t[3] * source.height,
                  },
                }
              : {}),
            ...(shape.shape === 'ellipse'
              ? { mask: { shape: 'ellipse' as const } }
              : same
                ? { mask: { shape: 'rounded' as const, radius: same } }
                : {}),
          });
          continue;
        }
        layers.push({
          ...base,
          ...shape,
          fill: { type: 'image', assetId, fit },
          opacity: paint.opacity,
          ...stroke,
        } as CalqoLayer);
        continue;
      }
      if (paint && isPlain(paint)) {
        const id = this.variable(paint.variable, paint.color);
        if (id) bound.fill = id;
      }
      layers.push({
        ...base,
        ...shape,
        fill: paint
          ? this.fill(paint, box, notes)
          : { type: 'solid', color: 'transparent' },
        ...stroke,
        ...(Object.keys(bound).length ? { variables: bound } : {}),
      } as CalqoLayer);
    }
    return layers;
  }

  // --- Text ----------------------------------------------------------------

  private text(node: FigText, m: Matrix, place: Place, notes: DesignNote[]) {
    const { fonts, locale } = this.options;
    const segments = node.segments.length
      ? node.segments
      : [{ text: '', family: 'Inter', weight: 400, size: 16, fills: [] }];
    const lead = segments.reduce((a, b) =>
      b.text.length > a.text.length ? b : a,
    );
    const familyOf = (name: string) => {
      const found = fonts.get(name);
      if (found?.toLowerCase() !== name.toLowerCase())
        if (!notes.some((note) => note.code === 'font' && note.detail === name))
          notes.push({ code: 'font', outcome: 'converted', detail: name });
      return found ?? 'Inter';
    };
    const colorOf = (segment: FigText['segments'][number]) => {
      const paint = segment.fills.at(-1);
      if (!paint) return 'transparent';
      if (paint.type === 'solid') {
        if (segment.fills.length > 1)
          notes.push({ code: 'textStyle', outcome: 'converted' });
        return normalColor(paint.color, paint.opacity)!;
      }
      if (paint.type === 'image') {
        notes.push({ code: 'pattern', outcome: 'converted' });
        return '#000000';
      }
      return normalColor(paint.stops[0].color, paint.stops[0].opacity)!;
    };
    const face = {
      family: familyOf(lead.family),
      size: lead.size,
      weight: lead.weight,
      italic: !!lead.italic,
    };
    const natural = fontLine(face);
    const leading = lead.leading ?? natural.height;
    const base = {
      ...face,
      color: colorOf(lead),
      spacing: lead.spacing ?? 0,
      underline: lead.decoration === 'underline',
    };
    let text = '';
    const runs: TextRun[] = [];
    let row = 0;
    for (const segment of segments) {
      let value = segment.text.replace(/\r\n?|\u2028|\u2029/g, '\n');
      if (segment.case && segment.case !== 'small-caps') {
        value =
          segment.case === 'upper'
            ? value.toLocaleUpperCase(locale)
            : segment.case === 'lower'
              ? value.toLocaleLowerCase(locale)
              : value.replace(
                  /(^|[\s-])(\p{L})/gu,
                  (_, gap: string, letter: string) =>
                    gap + letter.toLocaleUpperCase(locale),
                );
        notes.push({ code: 'textTransform', outcome: 'converted' });
      }
      if (
        segment.case === 'small-caps' ||
        segment.decoration === 'strikethrough'
      )
        notes.push({ code: 'textStyle', outcome: 'converted' });
      if (segment.list) {
        // Markers become part of the text.
        value = value.replace(/(^|\n)(?=[^\n])/g, (match, gap: string, at) =>
          at === 0 && text && !text.endsWith('\n')
            ? match
            : `${gap}${segment.list === 'ordered' ? `${++row}.` : '•'} `,
        );
        notes.push({ code: 'textStyle', outcome: 'converted' });
      } else row = 0;
      if (Math.abs(segment.size - lead.size) > 0.01 * lead.size)
        notes.push({ code: 'textSize', outcome: 'converted' });
      if (
        segment.leading !== undefined &&
        Math.abs(segment.leading - leading) > 0.5
      )
        notes.push({ code: 'textSpacing', outcome: 'converted' });
      const start = text.length;
      text += value;
      const change: Partial<TextRun> = {};
      const family = familyOf(segment.family);
      const color = segment === lead ? base.color : colorOf(segment);
      const spacing = segment.spacing ?? 0;
      if (family !== base.family) change.fontFamily = family;
      if (segment.weight !== base.weight) change.fontWeight = segment.weight;
      if (!!segment.italic !== base.italic)
        change.fontStyle = segment.italic ? 'italic' : 'normal';
      if ((segment.decoration === 'underline') !== base.underline)
        change.textDecoration = base.underline ? 'none' : 'underline';
      if (color !== base.color) change.color = color;
      if (Math.abs(spacing - base.spacing) > 0.01)
        change.letterSpacing = clamp(spacing, -100, 400);
      if (
        Object.keys(change).length &&
        text.length > start &&
        runs.length < TEXT_RUN_LIMIT
      )
        runs.push({ ...change, start, end: text.length });
    }
    if (lead.fills.at(-1)?.type === 'gradient')
      notes.push({ code: 'gradient', outcome: 'converted' });
    if (node.resize === 'truncate')
      notes.push({ code: 'textStyle', outcome: 'converted' });
    const line = this.stroke(node.stroke, notes);
    const placed = decompose(m);
    if (!placed) notes.push({ code: 'textStyle', outcome: 'converted' });
    // Room for rounding, so that a line that fits in Figma does not wrap.
    const slack =
      node.resize === 'both' && !place.flows
        ? Math.ceil(lead.size * 0.1) + 1
        : 0;
    const left =
      node.align === 'center' ? slack / 2 : node.align === 'right' ? slack : 0;
    const down = place.flows ? 0 : natural.shift - middleShift(face);
    const paint = lead.fills.at(-1);
    const variable =
      paint && isPlain(paint)
        ? this.variable(paint.variable, paint.color)
        : undefined;
    const layer: TextLayer = {
      ...this.base(node, place),
      type: 'text',
      ...apply(m, -left, down),
      w: Math.max(1, node.w + slack),
      h: Math.max(1, node.h),
      rotation: placed?.rotation ?? 0,
      text: { [locale]: text },
      style: {
        fontFamily: base.family,
        fontSize: lead.size,
        fontWeight: lead.weight,
        fontStyle: base.italic ? 'italic' : 'normal',
        textDecoration: base.underline ? 'underline' : 'none',
        color: base.color,
        align: node.align,
        lineHeight: Math.max(0.01, leading / lead.size),
        letterSpacing: base.spacing,
        ...(node.valign && node.valign !== 'top'
          ? { verticalAlign: node.valign }
          : {}),
        ...(node.paragraph
          ? { paragraphSpacing: Math.min(2000, node.paragraph) }
          : {}),
        ...(line ? { stroke: line.style } : {}),
      },
      ...(runs.length ? { runs: { [locale]: runs } } : {}),
      ...(variable ? { variables: { text: variable } } : {}),
    };
    if (lead.style && segments.every((s) => s.style?.id === lead.style!.id))
      this.link(layer, lead.style.name);
    return layer;
  }

  /** Follow a named style, if the project has none of that name that differs. */
  private link(layer: TextLayer, name: string) {
    const label = name.trim().slice(0, 64);
    if (!label) return;
    const known = [
      ...(this.options.project?.typographyStyles ?? []),
      ...this.styles,
    ];
    let style = known.find((entry) => entry.name === label);
    if (!style) {
      if (known.length >= COLLECTION_LIMITS.typographyStyles) return;
      style = {
        id: createId('type'),
        name: label,
        style: pickTypography(layer.style),
      };
      this.styles.push(style);
    }
    if (!typographyDiff(layer.style, style.style).length)
      layer.typographyStyleId = style.id;
  }

  // --- Containers ----------------------------------------------------------

  private layout(
    node: FigFrame,
    notes: DesignNote[],
  ): { layout: AutoLayout; variables?: GroupLayer['variables'] } | null {
    const { layout } = node;
    if (!layout) return null;
    const flow = node.children.filter((c) => !c.hidden && !c.item?.absolute);
    const drop = () => {
      notes.push({ code: 'layout', outcome: 'converted' });
      return null;
    };
    if (
      layout.direction === 'wrap' ||
      layout.direction === 'grid' ||
      layout.gap < 0 ||
      flow.some(({ matrix }) => {
        const placed = decompose(matrix);
        return !placed || Math.abs(placed.rotation) > 0.01;
      })
    )
      return drop();
    const { direction } = layout;
    const vertical = direction === 'vertical';
    let { gap } = layout;
    const padding = [...layout.padding] as FigLayout['padding'];
    if (layout.align === 'baseline')
      notes.push({ code: 'layout', outcome: 'converted' });
    // Calqo packs a row at its start. Give the rest of the space to the padding
    // or the gap, so everything stays where it is.
    if (
      layout.justify !== 'start' &&
      layout[vertical ? 'height' : 'width'] !== 'hug' &&
      flow.length &&
      !flow.some((c) => c.item?.[vertical ? 'height' : 'width'] === 'fill')
    ) {
      const at = vertical ? 5 : 4;
      const long = (c: FigNode) => (vertical ? c.h : c.w);
      const before = flow[0].matrix[at];
      const last = flow.at(-1)!;
      const after = (vertical ? node.h : node.w) - last.matrix[at] - long(last);
      if (before < 0 || after < -0.5) return drop();
      if (layout.justify === 'between' && flow.length > 1)
        gap = Math.max(
          0,
          flow[1].matrix[at] - flow[0].matrix[at] - long(flow[0]),
        );
      if (
        Math.abs(before - padding[vertical ? 0 : 3]) > 0.5 ||
        gap !== layout.gap
      )
        notes.push({ code: 'layout', outcome: 'converted' });
      padding[vertical ? 0 : 3] = before;
      padding[vertical ? 2 : 1] = Math.max(0, after);
    }
    const bound: NonNullable<GroupLayer['variables']> = {};
    const gapId =
      gap === layout.gap ? this.variable(layout.gapVariable, gap) : undefined;
    const [top, right, bottom, left] = padding;
    const paddingId =
      new Set(padding).size === 1
        ? this.variable(layout.paddingVariable, top)
        : undefined;
    if (gapId) bound.gap = gapId;
    if (paddingId) bound.padding = paddingId;
    return {
      layout: {
        direction,
        gap,
        padding: { top, right, bottom, left },
        align: layout.align === 'baseline' ? 'start' : layout.align,
        width: layout.width === 'hug' ? 'hug' : 'fixed',
        height: layout.height === 'hug' ? 'hug' : 'fixed',
      },
      ...(Object.keys(bound).length ? { variables: bound } : {}),
    };
  }

  /** The layers in a container, with masks bound to what they mask. */
  private async inside(nodes: FigNode[], place: Place): Promise<CalqoLayer[]> {
    const out: CalqoLayer[] = [];
    let source: CalqoLayer | null = null;
    let used = false;
    for (const node of nodes) {
      const made = await this.convert(node, place);
      if (!made.length) continue;
      if (node.mask) {
        if (source && !used) source.visible = false;
        const [mask] = made;
        if (node.mask === 'luminance')
          this.report(mask, [{ code: 'luminance', outcome: 'converted' }]);
        if (node.mask === 'vector' && mask.type === 'shape') {
          mask.fill = { type: 'solid', color: '#000000' };
          delete mask.stroke;
          delete mask.variables;
        }
        delete mask.blendMode;
        mask.opacity = 1;
        source = mask.visible ? mask : null;
        used = false;
        out.push(mask);
        continue;
      }
      if (!source) out.push(...made);
      else
        for (const layer of made) {
          const bound = this.bind(layer, source, out, node, place);
          if (bound.visible) used = true;
          out.push(bound);
        }
    }
    // A mask shows itself when it masks nothing that is visible.
    if (source && !used) source.visible = false;
    return out;
  }

  /** A layer takes one mask, so a second one goes on a group around it. */
  private bind(
    layer: CalqoLayer,
    source: CalqoLayer,
    siblings: CalqoLayer[],
    node: FigNode,
    place: Place,
  ): CalqoLayer {
    const layerMask = { kind: 'clip' as const, sourceId: source.id };
    const own = layer.layerMask;
    if (!own) return { ...layer, layerMask };
    const inner =
      own.kind === 'clip' && siblings.find(({ id }) => id === own.sourceId);
    if (!inner || place.flows) {
      this.report(layer, [{ code: 'mask', outcome: 'converted' }]);
      return layer;
    }
    const mask = {
      ...inner,
      id: this.base(node, place, '#inner').id,
    };
    const { layoutItem: _, ...bare } = layer;
    return {
      ...this.base(node, place, '#clip', layer.name),
      type: 'group',
      x: source.x,
      y: source.y,
      w: source.w,
      h: source.h,
      children: [bare as CalqoLayer, mask].map((child) => ({
        ...child,
        x: child.x - source.x,
        y: child.y - source.y,
        ...(child === bare ? { layerMask: { ...own, sourceId: mask.id } } : {}),
      })) as CalqoLayer[],
      layerMask,
    };
  }

  private async frame(
    node: Extract<FigNode, { type: 'frame' | 'group' }>,
    m: Matrix,
    place: Place,
    notes: DesignNote[],
    root = false,
  ): Promise<{ layer: CalqoLayer; painted: CalqoLayer[] } | null> {
    const placed = decompose(m);
    const frame = node.type === 'frame' ? node : null;
    const flow = frame && placed ? this.layout(frame, notes) : null;
    if (frame?.layout && !placed)
      notes.push({ code: 'layout', outcome: 'converted' });
    // A mirrored container has no box of its own, so its layers are mirrored.
    let origin = placed ? apply(m, 0, 0) : { x: 0, y: 0 };
    let size = { w: Math.max(1, node.w), h: Math.max(1, node.h) };
    let above: Matrix = IDENTITY;
    if (!placed) {
      const corners = [
        apply(m, 0, 0),
        apply(m, node.w, 0),
        apply(m, 0, node.h),
        apply(m, node.w, node.h),
      ];
      const x = Math.min(...corners.map((p) => p.x));
      const y = Math.min(...corners.map((p) => p.y));
      origin = { x, y };
      size = {
        w: Math.max(1, ...corners.map((p) => p.x - x)),
        h: Math.max(1, ...corners.map((p) => p.y - y)),
      };
      above = [m[0], m[1], m[2], m[3], m[4] - x, m[5] - y];
    }
    const inner: Place = {
      above,
      parts: place.parts,
      keys: this.keysOf(node, place),
      flows: !!flow,
    };
    const base = this.base(node, place);
    const children = await this.inside(node.children, inner);
    const covers: LayoutItem = {
      width: 'fill',
      height: 'fill',
      absolute: true,
    };
    const painted: CalqoLayer[] = [];
    if (frame && !root && (frame.fills.length || frame.stroke)) {
      const own = await this.paint(
        frame,
        above,
        { w: node.w, h: node.h },
        inner,
        '#fill',
        notes,
      );
      if (flow) for (const layer of own) layer.layoutItem = covers;
      painted.push(...own);
    }
    if (frame?.clip && (!root || frame.radii?.some((r) => r > 0)))
      this.clip(frame, children, inner, above, !!flow);
    if (!children.length && !painted.length) return null;
    const layer: GroupLayer = {
      ...base,
      type: 'group',
      ...origin,
      ...size,
      rotation: placed?.rotation ?? 0,
      children: [...painted, ...children],
      ...(flow ? { layout: flow.layout } : {}),
      ...(flow?.variables ? { variables: flow.variables } : {}),
    };
    return { layer, painted };
  }

  /** Cut off what reaches out of a frame, and only that. */
  private clip(
    node: FigFrame,
    children: CalqoLayer[],
    place: Place,
    above: Matrix,
    flows: boolean,
  ) {
    const { w, h } = node;
    const radii = layerCornerRadii({ w, h, cornerRadii: node.radii });
    const [tl, tr, br, bl] = radii;
    // Points that a rounded corner cuts off.
    const cut = [
      [tl, tl * 0.2, tl * 0.2],
      [tr, w - tr * 0.2, tr * 0.2],
      [br, w - br * 0.2, h - br * 0.2],
      [bl, bl * 0.2, h - bl * 0.2],
    ]
      .filter(([r]) => r > 1)
      .map(([, x, y]) => apply(above, x, y));
    const corners = [apply(above, 0, 0), apply(above, w, h)];
    const left = Math.min(...corners.map((p) => p.x)) - 0.5;
    const top = Math.min(...corners.map((p) => p.y)) - 0.5;
    const right = Math.max(...corners.map((p) => p.x)) + 0.5;
    const bottom = Math.max(...corners.map((p) => p.y)) + 0.5;
    const masks = new Set(
      children.flatMap(({ layerMask }) =>
        layerMask?.kind === 'clip' ? [layerMask.sourceId] : [],
      ),
    );
    let mask: CalqoLayer | undefined;
    children.forEach((layer, i) => {
      if (!layer.visible || masks.has(layer.id)) return;
      const box = cover(layer);
      const inside =
        box.x >= left &&
        box.y >= top &&
        box.x + box.w <= right &&
        box.y + box.h <= bottom &&
        !cut.some(
          (p) =>
            p.x > box.x &&
            p.x < box.x + box.w &&
            p.y > box.y &&
            p.y < box.y + box.h,
        );
      if (inside) return;
      if (!mask) {
        const outline = this.outline(node, above, { w, h });
        if (!outline) return;
        mask = {
          ...this.base(node, place, '#mask', `${node.name} · mask`),
          ...outline.shape,
          fill: { type: 'solid', color: '#000000' },
          ...(flows
            ? { layoutItem: { width: 'fill', height: 'fill', absolute: true } }
            : {}),
        } as CalqoLayer;
      }
      children[i] = this.bind(layer, mask, children, node, place);
    });
    if (mask) children.push(mask);
  }

  private async convert(node: FigNode, place: Place): Promise<CalqoLayer[]> {
    this.options.signal.throwIfAborted();
    const m = multiply(place.above, node.matrix);
    // Made by Calqo to hold a layer and its mask.
    if (node.link?.wrap && childrenOf(node).length)
      return this.inside(childrenOf(node), { ...place, above: m });
    const notes = this.notesOf(node);
    let layer: CalqoLayer | undefined;
    switch (node.type) {
      case 'text':
        layer = this.text(node, m, place, notes);
        break;
      case 'picture': {
        if (!this.has(node.image)) return [];
        const placed = decompose(m);
        layer = {
          ...this.base(node, place),
          type: 'image',
          fit: 'stretch',
          ...apply(m, 0, 0),
          w: Math.max(1, node.w),
          h: Math.max(1, node.h),
          rotation: placed?.rotation ?? 0,
          assetId: await this.picture(node.image, node.name),
        };
        break;
      }
      case 'shape': {
        const layers = await this.paint(node, m, node, place, '', notes);
        if (!layers.length) {
          this.entries.push({
            name: node.name,
            outcome: 'skipped',
            notes: [{ code: 'tooComplex', outcome: 'skipped' }],
          });
          return [];
        }
        [layer] = layers;
        if (layers.length > 1) layer = this.stack(node, layers, place);
        break;
      }
      default: {
        const result = await this.frame(node, m, place, notes);
        if (!result) return [];
        layer = result.layer;
        // Figma draws the shadow of a filled frame around its shape.
        const [box] = result.painted;
        const effects = box && this.effects(node, notes);
        if (effects?.stack && !effects.blur) {
          box.effects = effects;
          this.settle(layer, { ...node, effects: undefined }, notes);
        } else this.settle(layer, node, notes);
        if (layer.type === 'group' && node.type === 'frame' && node.component)
          layer = this.instance(layer, node, place, notes);
        if (notes.length || node.type === 'frame') this.report(layer, notes);
        return [layer];
      }
    }
    this.settle(layer, node, notes);
    this.report(layer, notes);
    return [layer];
  }

  private stack(node: FigNode, layers: CalqoLayer[], place: Place): GroupLayer {
    // The group is what the node is, and its last layer one of the paints.
    const top = layers.at(-1)!;
    const { x, y, w, h, rotation } = top;
    const base = this.base(node, place);
    const inner = this.base(node, place, '#top');
    const home = invert(matrixOf(top))!;
    return {
      ...base,
      type: 'group',
      x,
      y,
      w,
      h,
      rotation,
      children: layers.map((layer) => {
        const at = apply(home, layer.x, layer.y);
        return {
          ...layer,
          ...(layer === top ? { id: inner.id } : {}),
          ...at,
          rotation: 0,
        };
      }),
    };
  }

  // --- Components ----------------------------------------------------------

  async define(): Promise<void> {
    for (const { id, name, node, link } of this.source.manifest.components) {
      if (node.type !== 'frame') continue;
      const notes: DesignNote[] = [];
      const made = await this.frame(
        { ...node, matrix: IDENTITY },
        IDENTITY,
        { above: IDENTITY, parts: true },
        notes,
      );
      if (made?.layer.type !== 'group') continue;
      const { w, h, layout, variables, children } = made.layer;
      const parts = flattenLayers(children);
      if (new Set(parts.map((part) => part.id)).size !== parts.length) continue;
      this.components.set(id, {
        source: `${this.file}/${id}`,
        remote: revisionOf({ ...node, matrix: IDENTITY }),
        ...(link?.remote ? { link: { ...link, remote: link.remote } } : {}),
        def: {
          id: createId('cmp'),
          name: name.trim().slice(0, 64) || 'Component',
          w,
          h,
          children,
          ...(layout ? { layout } : {}),
          ...(variables ? { variables } : {}),
        },
      });
    }
  }

  /** Follow the component, if its content with this instance's changes comes
   * out the same. Anything else stays a plain group. */
  private instance(
    layer: GroupLayer,
    node: FigFrame,
    place: Place,
    notes: DesignNote[],
  ): GroupLayer {
    const { component } = node;
    if (!component || place.parts || place.keys) {
      if (component && place.parts)
        notes.push({
          code: 'componentNested',
          outcome: 'converted',
          detail: node.name,
        });
      return layer;
    }
    const found = this.components.get(component.id);
    const plain = () => {
      notes.push({
        code: 'componentPlain',
        outcome: 'converted',
        detail: node.name,
      });
      return layer;
    };
    if (!found) return plain();
    const { def } = found;
    const { locale } = this.options;
    if (component.main) {
      // The frame is the component, so its layers are the parts.
      const main = createInstance(def, layer, { main: true, name: layer.name });
      this.settleInstance(main, layer);
      return main;
    }
    const keys = this.keys;
    const parts = new Map(flattenLayers(def.children).map((p) => [p.id, p]));
    const overrides: Record<string, ComponentOverride> = {};
    for (const child of flattenLayers(layer.children)) {
      const key = keys.get(child.id);
      const part = key && parts.get(key);
      if (!part || part.type !== child.type) return plain();
      // A new name changes nothing to see, and Calqo has none for parts.
      child.name = part.name;
      const change = partOverride(part, part, child, undefined);
      if (change) overrides[key] = change;
    }
    const shell: ComponentInstanceLayer = {
      ...layer,
      component: { id: def.id },
    };
    const rebuilt = syncInstance(
      shell,
      def,
      Object.keys(overrides).length ? overrides : undefined,
      { x: 1, y: 1 },
    );
    const like = (group: GroupLayer, name: (l: CalqoLayer) => string) =>
      hashContent(group.children, locale, name, {
        ...group,
        id: '',
        layout: def.layout,
      });
    const sameSize = (dim: 'w' | 'h', sizing: 'width' | 'height') =>
      def.layout?.[sizing] === 'hug' || Math.abs(layer[dim] - def[dim]) < 0.05;
    if (
      !sameSize('w', 'width') ||
      !sameSize('h', 'height') ||
      like(rebuilt, (l) => l.componentKey ?? '') !==
        like(layer, (l) => keys.get(l.id) ?? '')
    )
      return plain();
    this.settleInstance(rebuilt, layer);
    return rebuilt;
  }

  private settleInstance(instance: GroupLayer, layer: GroupLayer) {
    const {
      children: _,
      layout: __,
      variables: ___,
      w: ____,
      h: _____,
      ...own
    } = layer;
    Object.assign(instance, own);
  }

  /** Component parts of the layers in the instance being read. */
  private keys = new Map<string, string>();

  // --- Pages ---------------------------------------------------------------

  async board(index: number): Promise<FigmaBoard> {
    const page = this.source.manifest.pages[index];
    const { node } = page;
    this.origins = new Map();
    this.hashes = hashNodes(node);
    const first = this.entries.length;
    const notes = this.notesOf(node);
    const board: FigmaBoard = {
      name: node.name || 'Frame',
      source: `${this.file}/${node.id}`,
      revision: revisionOf(node),
      width: Math.max(1, Math.round(page.width)),
      height: Math.max(1, Math.round(page.height)),
      background: { type: 'solid', color: 'transparent' },
      layers: [],
      origins: this.origins,
      ...(page.link ? { link: page.link } : {}),
    };
    if (node.type === 'frame' && !node.link?.layer) {
      const place: Place = { above: IDENTITY };
      const flat = { ...node, matrix: IDENTITY };
      const result = await this.frame(flat, IDENTITY, place, notes, true);
      const paper = await this.background(flat, board, notes);
      const group = result?.layer.type === 'group' ? result.layer : null;
      if (group?.layout) {
        group.layout = { ...group.layout, width: 'fixed', height: 'fixed' };
        board.layers = [...paper, group];
      } else {
        for (const [id, origin] of this.origins)
          if (origin.node === node.id) this.origins.delete(id);
        board.layers = [...paper, ...(group?.children ?? [])];
      }
      this.origins.set(BOARD, {
        node: node.id,
        remote: this.hashes.get(node.id)!,
        ...(node.link?.local && node.link.remote
          ? {
              link: {
                layer: BOARD,
                local: node.link.local,
                remote: node.link.remote,
              },
            }
          : {}),
      });
      if (notes.length)
        this.entries.push({
          name: board.name,
          outcome: worst(notes),
          notes,
        });
    } else
      board.layers = await this.convert(
        { ...node, matrix: IDENTITY },
        { above: IDENTITY },
      );
    // Keep only what is still there.
    const alive = new Set(flattenLayers(board.layers).map((l) => l.id));
    for (const id of this.origins.keys())
      if (id !== BOARD && !alive.has(id)) this.origins.delete(id);
    this.entries.splice(
      first,
      this.entries.length,
      ...this.entries
        .slice(first)
        .filter((entry) => !entry.layerId || alive.has(entry.layerId)),
    );
    return board;
  }

  /** The frame's own look as the artboard's background, or as a layer when a
   * background cannot show it. */
  private async background(
    node: FigFrame,
    board: FigmaBoard,
    notes: DesignNote[],
  ): Promise<CalqoLayer[]> {
    const { fills, stroke, radii } = node;
    if (!fills.length && !stroke) return [];
    const box = { x: 0, y: 0, w: board.width, h: board.height };
    const last = fills.at(-1);
    const covers = fills.length === 1 || (last && isPlain(last));
    if (!stroke && !radii?.some((r) => r > 0) && covers && last) {
      if (last.type !== 'image') {
        board.background = this.fill(last, box, notes);
        if (isPlain(last))
          board.backgroundVariable = this.variable(last.variable, last.color);
        return [];
      }
      if (last.opacity === 1 && this.has(last.image) && last.fit !== 'tile') {
        const plain = last.fit === 'fill' || last.fit === 'fit';
        if (!plain) notes.push({ code: 'imagePixels', outcome: 'converted' });
        board.background = {
          type: 'image',
          assetId: plain
            ? await this.picture(last.image, node.name)
            : await this.drawn(last, box, node.name),
          fit: last.fit === 'fit' ? 'contain' : 'cover',
        };
        return [];
      }
    }
    return this.paint(
      node,
      IDENTITY,
      { w: node.w, h: node.h },
      { above: IDENTITY },
      '#fill',
      notes,
    );
  }

  async run(indexes: number[]): Promise<FigmaDesign> {
    await this.define();
    const boards: FigmaBoard[] = [];
    for (const index of indexes) boards.push(await this.board(index));
    const used = new Set(
      boards.flatMap((board) =>
        flattenLayers(board.layers).flatMap((layer) =>
          layer.type === 'group' && layer.component ? [layer.component.id] : [],
        ),
      ),
    );
    return {
      boards,
      components: [...this.components.values()].filter(({ def }) =>
        used.has(def.id),
      ),
      variables: [...this.variables.values()],
      styles: this.styles,
      entries: this.entries,
    };
  }

  /** Where to collect the parts of an instance that is about to be read. */
  private keysOf(node: FigNode, place: Place) {
    if (place.parts || place.keys) return place.keys;
    if (node.type !== 'frame' || !node.component) return undefined;
    return (this.keys = new Map());
  }
}

function withRadii<T extends FigShape | FigFrame>(node: T, by: number): T {
  const change = (radii: [number, number, number, number]) =>
    radii.map((r) => (r > 0 ? Math.max(0, r + by) : 0)) as typeof radii;
  if (node.type === 'frame')
    return node.radii ? { ...node, radii: change(node.radii) } : node;
  if (node.geometry.kind !== 'rect' || !node.geometry.radii) return node;
  return {
    ...node,
    geometry: { ...node.geometry, radii: change(node.geometry.radii) },
  };
}

export function convertFigma(
  source: FigPackage,
  indexes: number[],
  options: Options,
): Promise<FigmaDesign> {
  return new Converter(source, options).run(indexes);
}
