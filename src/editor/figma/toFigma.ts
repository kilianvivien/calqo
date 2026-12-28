import { isTilted } from '@/editor/animation/space';
import { boardWithoutCharts } from '@/editor/charts/chartLayers';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  Fill,
  GroupLayer,
  StrokeStyle,
  TextLayer,
  TextRun,
} from '@/lib/schema';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { hasActiveFilters } from '@/editor/canvas/imageFilters';
import { layerStack } from '@/editor/canvas/layerEffects';
import { strokeProps } from '@/editor/canvas/shapeStyle';
import { coverCropRect } from '@/editor/canvas/coverCrop';
import { findComponent, isInstance } from '@/editor/components/components';
import { exportArtboardCanvas } from '@/editor/export/rasterExport';
import { resolveLocaleValue } from '@/editor/i18n-content/translationPipeline';
import { coverOf, matrixOf, reachOf } from '@/editor/interchange/bounds';
import {
  colorParts,
  DesignReadError,
  IDENTITY,
  multiply,
  normalColor,
  type DesignNote,
  type Matrix,
} from '@/editor/interchange/model';
import {
  canvasBlob,
  canvasOf,
  cropToInk,
  drawToBlob,
} from '@/editor/interchange/raster';
import { fontLine, middleShift } from '@/editor/interchange/textMetrics';
import { worst, type ReportEntry } from '@/editor/interchange/toLayers';
import { artboardForLocale, childSizing } from '@/editor/layout/autoLayout';
import { pathData } from '@/editor/paths/geometry';
import { operate } from '@/editor/paths/operations';
import { typographyDiff } from '@/editor/typography/typographyStyles';
import { runsFor } from '@/editor/typography/richText';
import { layerCornerRadii } from '@/editor/utils/shapeParams';
import { assetStorage } from '@/lib/adapters';
import { SVG_MIME } from '@/lib/utils/svg';
import { writePackage, type FigPackage } from './archive';
import {
  type FigEffect,
  type FigFrame,
  type FigGroup,
  type FigManifest,
  type FigNode,
  type FigPaint,
  type FigSegment,
  type FigStroke,
} from './format';
import { sha256 } from './hash';
import { hashBoard, hashDefinition, hashLayers } from './layerHash';
import { PACKAGE_FORMAT, PACKAGE_VERSION } from './version';

/** Writes artboards as a package that the Calqo plugin rebuilds in Figma. */

const SCALE = 2;
/** Figma takes pictures up to this size. */
const LARGEST = 4096;
type Bytes = Uint8Array<ArrayBuffer>;

/** The gradient's unit square on the box, turned into Figma's transform. */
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

function solid(color: string, variable?: string): FigPaint | null {
  const parts = colorParts(normalColor(color) ?? color);
  if (!parts || parts[3] === 0) return null;
  return {
    type: 'solid',
    color: normalColor(`rgb(${parts.slice(0, 3).map(Math.round).join()})`)!,
    opacity: parts[3],
    ...(variable && parts[3] === 1 ? { variable } : {}),
  };
}

function gradient(
  fill: Extract<Fill, { type: 'linear' | 'radial' }>,
  w: number,
  h: number,
): FigPaint {
  const stops = fill.stops.map(({ offset, color }) => {
    const [r, g, b, a] = colorParts(normalColor(color) ?? color) ?? [
      0, 0, 0, 1,
    ];
    return {
      offset,
      color: normalColor(`rgb(${[r, g, b].map(Math.round).join()})`)!,
      opacity: a,
    };
  });
  // Where the gradient's corner (0, 0), its x axis and its y axis are drawn,
  // as shares of the box.
  let square: Matrix;
  if (fill.type === 'radial') {
    const reach = Math.max(w, h);
    square = [
      reach / w,
      0,
      0,
      reach / h,
      0.5 - reach / w / 2,
      0.5 - reach / h / 2,
    ];
  } else {
    const angle = (fill.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const long = Math.abs(cos) * w + Math.abs(sin) * h;
    const [dx, dy] = [cos * long, sin * long];
    square = [
      dx / w,
      dy / h,
      -dy / w,
      dx / h,
      (w / 2 - dx / 2 + dy / 2) / w,
      (h / 2 - dy / 2 - dx / 2) / h,
    ];
  }
  return {
    type: 'gradient',
    shape: fill.type,
    transform: invert(square),
    stops,
    opacity: 1,
  };
}

function strokeOf(
  stroke: StrokeStyle | undefined,
  variable?: string,
): FigStroke | undefined {
  if (!stroke?.width) return undefined;
  const paint = solid(stroke.color, variable);
  if (!paint) return undefined;
  const { dash, lineCap } = strokeProps(stroke);
  return {
    paints: [paint],
    weight: stroke.width,
    align: 'center',
    ...(dash?.length ? { dash } : {}),
    ...(lineCap && lineCap !== 'butt'
      ? { cap: lineCap as 'round' | 'square' }
      : {}),
    ...(stroke.join && stroke.join !== 'miter' ? { join: stroke.join } : {}),
  };
}

/** Effects that Figma has too. Null when one is Calqo's own. */
function effectsOf(layer: CalqoLayer): FigEffect[] | null {
  const out: FigEffect[] = [];
  const stack = layerStack(layer);
  const shadow = layer.type === 'shape' ? layer.effects?.shadow : undefined;
  if (layer.type === 'text' && layer.style.shadow) return null;
  for (const fx of stack) {
    if (fx.type !== 'dropShadow' && fx.type !== 'innerShadow') return null;
    out.push({
      type: fx.type === 'dropShadow' ? 'drop-shadow' : 'inner-shadow',
      x: fx.offsetX,
      y: fx.offsetY,
      blur: fx.blur,
      color: fx.color.toLowerCase(),
      opacity: fx.opacity,
    });
  }
  if (shadow && !layer.sticker) {
    const paint = solid(shadow.color);
    if (paint?.type === 'solid')
      out.push({
        type: 'drop-shadow',
        x: shadow.offsetX,
        y: shadow.offsetY,
        blur: shadow.blur,
        color: paint.color,
        opacity: paint.opacity * (shadow.opacity ?? 1),
      });
  }
  if (layer.effects?.blur)
    out.push({ type: 'layer-blur', blur: layer.effects.blur * 2 });
  return out;
}

const HINTS = {
  start: 'start',
  center: 'center',
  end: 'end',
  scale: 'scale',
} as const;

interface Parent {
  layout?: GroupLayer['layout'];
  /** ID prefix inside a component definition. */
  scope: string;
  /** Inside an instance, the component's scope. */
  instance?: string;
}

class Writer {
  readonly images = new Map<string, Bytes>();
  readonly manifest: FigManifest;
  readonly renders: Bytes[] = [];
  readonly entries: ReportEntry[] = [];
  private hashes = new Map<string, string>();
  private sent = new Set<string>();
  private readonly pictures = new Map<string, Promise<string | null>>();
  private board!: CalqoArtboard;
  private pixels = 0;

  constructor(
    private readonly project: CalqoProject,
    private readonly locale: string,
    private readonly signal: AbortSignal,
  ) {
    this.manifest = {
      format: PACKAGE_FORMAT,
      version: PACKAGE_VERSION,
      from: 'calqo',
      created: new Date().toISOString(),
      file: { id: project.id, name: project.name },
      locale,
      pages: [],
      components: [],
      variables: [],
      images: {},
    };
  }

  private note(layer: CalqoLayer, ...notes: DesignNote[]) {
    this.entries.push({
      layerId: layer.id,
      artboardId: this.board.id,
      name: layer.name,
      outcome: worst(notes),
      notes,
    });
  }

  private variable(id: string | undefined): string | undefined {
    if (!id) return undefined;
    const { colors = [], spacing = [] } = this.project.variables ?? {};
    const found = [...colors, ...spacing].find((entry) => entry.id === id);
    if (!found) return undefined;
    const value =
      typeof found.value === 'string'
        ? (normalColor(found.value) ?? '')
        : found.value;
    if (typeof value === 'string' && !/^#[0-9a-f]{6}$/.test(value))
      return undefined;
    if (!this.manifest.variables.some((entry) => entry.id === id))
      this.manifest.variables.push({ id, name: found.name, value, link: id });
    return id;
  }

  // --- Pictures ------------------------------------------------------------

  private async keep(blob: Blob, width: number, height: number) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const digest = sha256(bytes);
    if (!this.images.has(digest)) {
      this.images.set(digest, bytes);
      this.manifest.images[digest] = {
        type: blob.type as 'image/png',
        width,
        height,
      };
    }
    return digest;
  }

  /** An image of the project in a form that Figma opens. */
  private asset(id: string): Promise<string | null> {
    let found = this.pictures.get(id);
    if (!found) {
      found = (async () => {
        const blob = await assetStorage.getAssetBlob(id);
        if (!blob || blob.type === SVG_MIME) return null;
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        bitmap.close();
        this.pixels += width * height;
        if (this.pixels > LIMITS.totalPixels)
          throw new DesignReadError('tooLarge');
        const scale = Math.min(1, LARGEST / Math.max(width, height));
        if (
          scale === 1 &&
          ['image/png', 'image/jpeg', 'image/gif'].includes(blob.type)
        )
          return this.keep(blob, width, height);
        const drawn = await drawToBlob(blob, width * scale, height * scale);
        return this.keep(drawn.blob, drawn.width, drawn.height);
      })();
      this.pictures.set(id, found);
    }
    return found;
  }

  /** The layer drawn alone, for what Figma cannot build. */
  private async picture(layer: CalqoLayer, m: Matrix): Promise<FigNode[]> {
    const box = coverOf(IDENTITY, layer.w, layer.h, reachOf(layer));
    const ratio = Math.min(SCALE, LARGEST / Math.max(box.w, box.h));
    this.pixels += box.w * box.h * ratio * ratio;
    if (this.pixels > LIMITS.totalPixels) throw new DesignReadError('tooLarge');
    const canvas = await exportArtboardCanvas({
      artboard: {
        ...this.board,
        width: box.w,
        height: box.h,
        layers: [
          {
            ...layer,
            x: -box.x,
            y: -box.y,
            rotation: 0,
            opacity: 1,
            visible: true,
            blendMode: undefined,
            ...(layer.layerMask?.kind === 'clip' && !isTilted(layer.space)
              ? { layerMask: undefined }
              : {}),
          } as CalqoLayer,
        ],
      },
      locale: this.locale,
      pixelRatio: ratio,
      transparent: true,
    });
    const found = cropToInk(canvas);
    canvas.width = canvas.height = 0;
    this.note(layer, { code: 'exportRaster', outcome: 'rasterized' });
    if (!found) return [];
    const { width, height } = found.canvas;
    const x = box.x + found.box.x / ratio;
    const y = box.y + found.box.y / ratio;
    const w = found.box.w / ratio;
    const h = found.box.h / ratio;
    const image = await this.keep(
      await canvasBlob(found.canvas),
      width,
      height,
    );
    const { effects: _, ...base } = this.base(layer, m, null);
    return [
      {
        ...base,
        type: 'picture',
        matrix: multiply(m, [1, 0, 0, 1, x, y]),
        w,
        h,
        image,
        ...(base.link
          ? {
              link: {
                ...base.link,
                pad: [-x, -y, x + w - layer.w, y + h - layer.h],
              },
            }
          : {}),
      },
    ];
  }

  // --- Layers --------------------------------------------------------------

  private parent: Parent = { scope: '' };

  private base(layer: CalqoLayer, m: Matrix, effects: FigEffect[] | null) {
    const { scope, instance, layout } = this.parent;
    const local = this.hashes.get(layer.id);
    const linked = !instance && (scope || local);
    if (linked && !scope) this.sent.add(layer.id);
    const sizing = (dim: 'w' | 'h') => {
      const own = layer.layoutItem?.[dim === 'w' ? 'width' : 'height'];
      const cross = (layout!.direction === 'vertical') === (dim === 'w');
      const size = childSizing(layer, layout!, dim);
      return cross &&
        layout!.align === 'stretch' &&
        size !== 'hug' &&
        own !== 'fixed'
        ? 'fill'
        : size;
    };
    const { resizeHints: hints, layoutItem } = layer;
    return {
      id: scope + layer.id,
      name: layer.name,
      ...(layer.visible ? {} : { hidden: true as const }),
      ...(layer.locked ? { locked: true as const } : {}),
      ...(layer.opacity < 1 ? { opacity: layer.opacity } : {}),
      ...(layer.blendMode && layer.blendMode !== 'normal'
        ? { blend: layer.blendMode }
        : {}),
      matrix: m,
      w: layer.w,
      h: layer.h,
      ...(effects?.length ? { effects } : {}),
      ...(hints && !layout
        ? {
            constraints: [HINTS[hints.horizontal], HINTS[hints.vertical]] as [
              'start',
              'start',
            ],
          }
        : {}),
      ...(layout
        ? {
            item: layoutItem?.absolute
              ? { absolute: true as const }
              : { width: sizing('w'), height: sizing('h') },
          }
        : {}),
      ...(instance && layer.componentKey
        ? { part: instance + layer.componentKey }
        : {}),
      ...(linked
        ? { link: { layer: layer.id, ...(local ? { local } : {}) } }
        : {}),
    };
  }

  private async write(layer: CalqoLayer): Promise<FigNode[]> {
    this.signal.throwIfAborted();
    const m = matrixOf(layer);
    const effects = effectsOf(layer);
    const mask = layer.layerMask;
    if (
      !effects ||
      layer.sticker ||
      isTilted(layer.space) ||
      (mask && mask.kind !== 'clip' && !mask.disabled)
    )
      return this.picture(layer, m);
    switch (layer.type) {
      case 'text':
        return this.text(layer, m, effects);
      case 'shape':
        return this.shape(layer, m, effects);
      case 'image':
        return this.image(layer, m, effects);
      case 'group':
        return [await this.group(layer, m, effects)];
      default:
        return this.picture(layer, m);
    }
  }

  private async paintOf(
    layer: Extract<CalqoLayer, { type: 'shape' }>,
  ): Promise<FigPaint[] | null> {
    const { fill, w, h } = layer;
    if (fill.type === 'solid') {
      const paint = solid(fill.color, this.variable(layer.variables?.fill));
      return paint ? [paint] : [];
    }
    if (fill.type === 'linear' || fill.type === 'radial')
      return [gradient(fill, Math.max(w, 0.01), Math.max(h, 0.01))];
    if (fill.type === 'image') {
      const image = await this.asset(fill.assetId);
      if (!image) return null;
      return [
        {
          type: 'image',
          image,
          fit: { cover: 'fill', contain: 'fit', stretch: 'crop' }[
            fill.fit
          ] as 'fill',
          ...(fill.fit === 'stretch' ? { transform: IDENTITY } : {}),
          opacity: 1,
        },
      ];
    }
    return null;
  }

  private async shape(
    layer: Extract<CalqoLayer, { type: 'shape' }>,
    m: Matrix,
    effects: FigEffect[],
  ): Promise<FigNode[]> {
    const fills = await this.paintOf(layer);
    if (
      !fills ||
      layer.stroke?.look ||
      layer.shape === 'arrow' ||
      layer.shape === 'freehand'
    )
      return this.picture(layer, m);
    const stroke = strokeOf(
      layer.stroke,
      this.variable(layer.variables?.stroke),
    );
    let geometry: Extract<FigNode, { type: 'shape' }>['geometry'];
    if (layer.shape === 'rect') {
      const radii = layerCornerRadii(layer);
      geometry = {
        kind: 'rect',
        ...(radii.some((r) => r > 0) ? { radii } : {}),
      };
    } else if (layer.shape === 'ellipse') geometry = { kind: 'ellipse' };
    else {
      const points = layer.points ?? [];
      let data = '';
      if (layer.shape === 'line') {
        for (let i = 0; i + 1 < points.length; i += 2)
          data += `${i ? 'L' : 'M'}${points[i]} ${points[i + 1]}`;
      } else {
        const { nodes } = await operate(
          [{ ...layer, x: 0, y: 0, rotation: 0 }],
          'convert',
          this.locale,
        );
        data = pathData(nodes);
      }
      if (!data) return this.picture(layer, m);
      geometry = {
        kind: 'path',
        paths: [{ rule: layer.fillRule ?? 'nonzero', data }],
      };
    }
    this.note(layer);
    return [
      {
        ...this.base(layer, m, effects),
        type: 'shape',
        geometry,
        fills: layer.shape === 'line' ? [] : fills,
        ...(stroke ? { stroke } : {}),
      },
    ];
  }

  private async image(
    layer: Extract<CalqoLayer, { type: 'image' }>,
    m: Matrix,
    effects: FigEffect[],
  ): Promise<FigNode[]> {
    const { mask, w, h } = layer;
    const round = mask?.shape === 'circle' || mask?.shape === 'ellipse';
    if (
      layer.frame ||
      hasActiveFilters(layer.filters) ||
      (mask && mask.shape !== 'rounded' && !round) ||
      (mask?.shape === 'circle' && Math.abs(w - h) > 0.5)
    )
      return this.picture(layer, m);
    const image = await this.asset(layer.assetId);
    if (!image) {
      if (await assetStorage.getAssetBlob(layer.assetId))
        return this.picture(layer, m);
      this.note(layer, {
        code: 'missingImage',
        outcome: 'skipped',
        detail: layer.name,
      });
      return [];
    }
    // Sizes of the original, which may have been larger than what is sent.
    const ref = this.project.assets.find(({ id }) => id === layer.assetId);
    const sent = this.manifest.images[image];
    const size = {
      w: ref?.width || sent.width,
      h: ref?.height || sent.height,
    };
    const focal = layer.focalPoint;
    const region =
      layer.crop ??
      (layer.fit === 'cover' &&
      focal &&
      (Math.abs(focal.x - 0.5) > 1e-3 || Math.abs(focal.y - 0.5) > 1e-3)
        ? (() => {
            const cut = coverCropRect(size.w, size.h, w, h, focal);
            return { x: cut.x, y: cut.y, w: cut.width, h: cut.height };
          })()
        : null);
    const transform: Matrix | null = region
      ? [
          region.w / size.w,
          0,
          0,
          region.h / size.h,
          region.x / size.w,
          region.y / size.h,
        ]
      : layer.fit === 'stretch'
        ? IDENTITY
        : null;
    this.note(layer);
    const radius = mask?.shape === 'rounded' ? (mask.radius ?? 0) : 0;
    return [
      {
        ...this.base(layer, m, effects),
        type: 'shape',
        geometry: round
          ? { kind: 'ellipse' }
          : {
              kind: 'rect',
              ...(radius ? { radii: [radius, radius, radius, radius] } : {}),
            },
        fills: [
          {
            type: 'image',
            image,
            fit: transform ? 'crop' : layer.fit === 'contain' ? 'fit' : 'fill',
            ...(transform ? { transform } : {}),
            opacity: 1,
          },
        ],
      },
    ];
  }

  private async text(
    layer: TextLayer,
    m: Matrix,
    effects: FigEffect[],
  ): Promise<FigNode[]> {
    if (layer.textEffects) return this.picture(layer, m);
    const { style } = layer;
    const text = resolveLocaleValue(layer.text, this.locale);
    const notes: DesignNote[] = [
      { code: 'exportFont', outcome: 'converted', detail: style.fontFamily },
    ];
    if (
      style.kerningPairs?.length ||
      style.opticalAlign ||
      style.textWrap === 'balance'
    )
      notes.push({ code: 'textStyle', outcome: 'converted' });
    const runs: TextRun[] = runsFor(layer, this.locale);
    const cuts = [
      ...new Set([
        0,
        text.length,
        ...runs.flatMap(({ start, end }) => [start, end]),
      ]),
    ]
      .filter((at) => at >= 0 && at <= text.length)
      .sort((a, b) => a - b);
    const named = this.project.typographyStyles?.find(
      ({ id }) => id === layer.typographyStyleId,
    );
    const follows = named && !typographyDiff(style, named.style).length;
    const segments: FigSegment[] = [];
    for (let i = 0; i + 1 < Math.max(2, cuts.length); i++) {
      const [start, end] = [cuts[i], cuts[i + 1] ?? cuts[i]];
      // Later runs win.
      const own: Partial<TextRun> = Object.assign(
        {},
        ...runs
          .filter((run) => run.start <= start && run.end >= end)
          .map((run) =>
            Object.fromEntries(
              Object.entries(run).filter(([, value]) => value !== undefined),
            ),
          ),
      );
      const weight = Number(own.fontWeight ?? style.fontWeight);
      const paint = solid(
        own.color ?? style.color,
        own.color ? undefined : this.variable(layer.variables?.text),
      );
      const spacing = own.letterSpacing ?? style.letterSpacing;
      segments.push({
        text: text.slice(start, end),
        family: own.fontFamily ?? style.fontFamily,
        weight: weight >= 1 ? weight : style.fontWeight === 'bold' ? 700 : 400,
        ...((own.fontStyle ?? style.fontStyle) === 'italic'
          ? { italic: true as const }
          : {}),
        size: style.fontSize,
        ...(spacing ? { spacing } : {}),
        leading: style.fontSize * style.lineHeight,
        ...((own.textDecoration ?? style.textDecoration) === 'underline'
          ? { decoration: 'underline' as const }
          : {}),
        fills: paint ? [paint] : [],
        ...(follows &&
        !own.fontFamily &&
        !own.fontWeight &&
        !own.fontStyle &&
        own.letterSpacing === undefined &&
        !own.textDecoration
          ? { style: { id: named.id, name: named.name } }
          : {}),
      });
    }
    const face = {
      family: style.fontFamily,
      size: style.fontSize,
      weight: Number(style.fontWeight) || 400,
      italic: style.fontStyle === 'italic',
    };
    const flows = this.parent.layout && !layer.layoutItem?.absolute;
    const base = this.base(layer, m, effects);
    const stroke = strokeOf(style.stroke);
    this.note(layer, ...notes);
    const { item } = base;
    return [
      {
        ...base,
        type: 'text',
        matrix: flows
          ? m
          : multiply(m, [
              1,
              0,
              0,
              1,
              0,
              middleShift(face) - fontLine(face).shift,
            ]),
        segments,
        align: style.align,
        ...(style.verticalAlign ? { valign: style.verticalAlign } : {}),
        resize:
          item?.height === 'hug'
            ? item.width === 'hug'
              ? 'both'
              : 'height'
            : 'none',
        ...(style.paragraphSpacing
          ? { paragraph: style.paragraphSpacing }
          : {}),
        ...(stroke ? { stroke } : {}),
      },
    ];
  }

  // --- Groups, masks and components ----------------------------------------

  private async within<T>(parent: Parent, run: () => Promise<T>): Promise<T> {
    const before = this.parent;
    this.parent = parent;
    try {
      return await run();
    } finally {
      this.parent = before;
    }
  }

  private async group(
    layer: GroupLayer,
    m: Matrix,
    effects: FigEffect[],
  ): Promise<FigFrame> {
    const { scope, instance } = this.parent;
    const base = this.base(layer, m, effects);
    let component: FigFrame['component'];
    let inner: Parent = { scope, instance, layout: layer.layout };
    if (isInstance(layer) && findComponent(this.project, layer.component.id)) {
      const { id, main } = layer.component;
      await this.define(id);
      component = { id, ...(main ? { main } : {}) };
      inner = { scope: '', instance: `${id}:`, layout: layer.layout };
    }
    const frame = await this.within(inner, () => this.box(layer, base));
    if (component) this.note(layer);
    return { ...frame, ...(component ? { component } : {}) };
  }

  private async define(id: string) {
    const { components } = this.manifest;
    if (components.some((entry) => entry.id === id)) return;
    const def = findComponent(this.project, id)!;
    const at = components.length;
    const { name, w, h, layout, variables, children } = def;
    // Hold the place, so a component never writes itself again.
    components.push({ id, name, node: null as unknown as FigNode });
    const holder: GroupLayer = {
      id,
      name,
      type: 'group',
      x: 0,
      y: 0,
      w,
      h,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      children,
      layout,
      variables,
    };
    const count = this.entries.length;
    const node = await this.within({ scope: `${id}:`, layout }, () =>
      this.box(holder, {
        id: `component:${id}`,
        name,
        matrix: IDENTITY,
        w,
        h,
      }),
    );
    this.entries.length = count;
    components[at] = {
      id,
      name,
      node,
      link: { component: id, local: hashDefinition(def, this.locale) },
    };
  }

  private async box(
    layer: GroupLayer,
    base: ReturnType<Writer['base']>,
  ): Promise<FigFrame> {
    const { layout, w, h } = layer;
    const masks = new Set(
      layer.children.flatMap(({ layerMask: mask }) =>
        mask?.kind === 'clip' ? [mask.sourceId] : [],
      ),
    );
    // A rectangle that covers the group is what Figma calls the frame's fill.
    const [first] = layer.children;
    const item = first?.layoutItem;
    const covers =
      first?.type === 'shape' &&
      first.shape === 'rect' &&
      (item?.absolute && item.width === 'fill' && item.height === 'fill'
        ? true
        : !layout &&
          Math.abs(first.x) < 0.01 &&
          Math.abs(first.y) < 0.01 &&
          Math.abs(first.w - w) < 0.01 &&
          Math.abs(first.h - h) < 0.01);
    const own = covers && !first.rotation ? first : undefined;
    const paint = own && effectsOf(own);
    const merged =
      own &&
      paint &&
      own.visible &&
      own.opacity === 1 &&
      !own.sticker &&
      !own.layerMask &&
      !own.stroke?.look &&
      !masks.has(own.id) &&
      (!own.blendMode || own.blendMode === 'normal') &&
      !(paint.length && base.effects)
        ? await this.paintOf({ ...own, w, h })
        : null;
    let fill: Partial<FigFrame> = {};
    if (own && merged) {
      const radii = layerCornerRadii({ ...own, w, h });
      const stroke = strokeOf(own.stroke, this.variable(own.variables?.stroke));
      const { scope, instance } = this.parent;
      const local = this.hashes.get(own.id);
      const linked = !instance && (scope || local);
      if (linked && !scope) this.sent.add(own.id);
      fill = {
        ...(stroke ? { stroke } : {}),
        ...(radii.some((r) => r > 0) ? { radii } : {}),
        ...(paint?.length ? { effects: paint } : {}),
        ...(linked
          ? {
              link: {
                ...base.link,
                fill: { layer: own.id, local: local ?? NONE },
              },
            }
          : {}),
      };
      this.note(own);
    }
    const rest = own && merged ? layer.children.slice(1) : layer.children;
    const children = await this.list(rest);
    const gap = this.variable(layer.variables?.gap);
    const padding = this.variable(layer.variables?.padding);
    const side = layout?.padding;
    const isolated =
      layer.isolated && !(layer.blendMode && layer.blendMode !== 'normal');
    return {
      ...base,
      ...(isolated ? { blend: 'normal' as const } : {}),
      type: 'frame',
      fills: merged ?? [],
      ...fill,
      ...(layout && side
        ? {
            layout: {
              direction: layout.direction,
              gap: layout.gap,
              padding: [side.top, side.right, side.bottom, side.left],
              align: layout.align === 'stretch' ? 'start' : layout.align,
              justify: 'start' as const,
              width: base.item?.width ?? layout.width,
              height: base.item?.height ?? layout.height,
              ...(gap ? { gapVariable: gap } : {}),
              ...(padding ? { paddingVariable: padding } : {}),
            },
          }
        : {}),
      children,
    };
  }

  /** Siblings, with every mask in front of the layers it cuts. */
  private async list(layers: CalqoLayer[]): Promise<FigNode[]> {
    const out: FigNode[] = [];
    const byId = new Map(layers.map((layer) => [layer.id, layer]));
    const sourceOf = (layer: CalqoLayer) => {
      const mask = layer.layerMask;
      if (!layer.visible || mask?.kind !== 'clip' || mask.disabled) return null;
      const source = byId.get(mask.sourceId);
      return source && source !== layer && source.layerMask?.kind !== 'clip'
        ? { source, plain: !mask.feather && !mask.invert }
        : null;
    };
    const used = new Set(
      layers.flatMap((layer) => sourceOf(layer)?.source.id ?? []),
    );
    const wrapped = new Set<string>();
    /** The group that the next layer may join, and its mask. */
    let open: FigGroup | null = null;
    let cutBy = '';
    for (const layer of layers) {
      if (used.has(layer.id)) continue;
      const found = sourceOf(layer);
      const nodes = await this.write(layer);
      if (!found) {
        open = null;
        out.push(...nodes);
        continue;
      }
      const { source, plain } = found;
      if (open && cutBy === source.id) {
        open.children.push(...nodes);
        continue;
      }
      if (!plain || wrapped.has(source.id))
        this.note(layer, { code: 'mask', outcome: 'converted' });
      if (wrapped.has(source.id)) {
        out.push(...nodes);
        continue;
      }
      wrapped.add(source.id);
      const cut = await this.write({ ...source, visible: true });
      const [target] = nodes;
      const node: FigGroup = {
        id: `mask:${this.parent.scope}${layer.id}`,
        name: layer.name,
        type: 'group',
        matrix: IDENTITY,
        w: this.board.width,
        h: this.board.height,
        link: { wrap: true },
        ...(this.parent.layout && target?.item ? { item: target.item } : {}),
        children: [
          ...cut.map((mask) => ({ ...mask, mask: 'alpha' as const })),
          ...nodes,
        ],
      };
      out.push(node);
      open = node;
      cutBy = source.id;
    }
    return out;
  }

  // --- Artboards -----------------------------------------------------------

  async add(source: CalqoArtboard) {
    const { locale } = this;
    const board = boardWithoutCharts(artboardForLocale(source, locale), locale);
    this.board = board;
    // A carousel page is sent with its number and shared background filled in,
    // but only an edit to the project counts as a change.
    const kept =
      this.project.artboards.find(({ id }) => id === source.id) ?? source;
    this.hashes = new Map([
      ...hashLayers(source.layers, locale),
      ...hashLayers(kept.layers, locale),
    ]);
    this.sent = new Set();
    this.parent = { scope: '' };
    const { width, height, background, backgroundVariable } = board;
    let fills: FigPaint[] = [];
    if (background.type === 'solid') {
      const paint = solid(background.color, this.variable(backgroundVariable));
      if (paint) fills = [paint];
    } else if (background.type === 'image') {
      const image = await this.asset(background.assetId);
      if (image)
        fills = [
          {
            type: 'image',
            image,
            fit: background.fit === 'contain' ? 'fit' : 'fill',
            opacity: 1,
          },
        ];
    } else fills = [gradient(background, width, height)];
    const children = await this.list(board.layers);
    const index = this.manifest.pages.length;
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = await exportArtboardCanvas({
      artboard: board,
      locale,
      transparent: background.type === 'solid' && !fills.length,
    });
    const small = canvasOf(width * scale, height * scale);
    small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
    canvas.width = canvas.height = 0;
    const render = { width: small.width, height: small.height };
    this.renders[index] = new Uint8Array(
      await (await canvasBlob(small)).arrayBuffer(),
    );
    this.manifest.pages.push({
      width,
      height,
      render,
      link: {
        project: this.project.id,
        board: board.id,
        layers: Object.fromEntries(
          [...this.hashes].filter(([id]) => this.sent.has(id)),
        ),
      },
      node: {
        id: board.id,
        name: board.name,
        type: 'frame',
        matrix: IDENTITY,
        w: width,
        h: height,
        fills,
        clip: true,
        link: { local: hashBoard(kept) },
        children,
      },
    });
  }

  finish(): FigPackage {
    const { manifest, images, renders } = this;
    return { manifest, images, renders };
  }
}

/** Parts of a component are compared as a whole, so they need no hash. */
const NONE = Array(4).fill('0'.repeat(12)).join('.');

/** The artboards as a package in memory, which the Sketch writer shares. */
export async function buildPackage(
  project: CalqoProject,
  boards: CalqoArtboard[],
  locale: string,
  signal: AbortSignal,
): Promise<{ pack: FigPackage; entries: ReportEntry[] }> {
  const writer = new Writer(project, locale, signal);
  for (const board of boards) await writer.add(board);
  signal.throwIfAborted();
  return { pack: writer.finish(), entries: writer.entries };
}

export async function writeFigma(
  ...input: Parameters<typeof buildPackage>
): Promise<{ blob: Blob; entries: ReportEntry[] }> {
  const { pack, entries } = await buildPackage(...input);
  const blob = new Blob([writePackage(pack)], { type: 'application/zip' });
  return { blob, entries };
}
