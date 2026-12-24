import type {
  FigComponent,
  FigEffect,
  FigFrame,
  FigLink,
  FigNode,
  FigPage,
  FigPaint,
  FigSegment,
  FigStroke,
  FigVariable,
} from '@/editor/figma/format';

/**
 * Reads frames from Figma into the package's own tree. This runs in Figma's
 * sandbox, which has no DOM and may lack newer built-ins, so keep to plain
 * JavaScript and take only types from modules that load Zod.
 */

export type Matrix = FigNode['matrix'];
type M = Matrix;
type NoteList = NonNullable<FigNode['notes']>;
export const HOME: M = [1, 0, 0, 1, 0, 0];

export const fromTransform = ([[a, c, e], [b, d, f]]: Transform): M => [
  a,
  b,
  c,
  d,
  e,
  f,
];
export const toTransform = (m: M): Transform => [
  [m[0], m[2], m[4]],
  [m[1], m[3], m[5]],
];
export const multiply = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
function invert(m: M): M {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

const hex = ({ r, g, b }: RGB) =>
  `#${[r, g, b]
    .map((n) =>
      Math.round(Math.min(1, Math.max(0, n)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const share = (n: number | undefined) =>
  Math.min(1, Math.max(0, n === undefined ? 1 : n));

/** Data that Calqo left on a node. A copy of the node has it too, so it names
 * the node it was written for. */
export function memory<T>(node: BaseNode, name: string): T | undefined {
  try {
    const text = node.getPluginData(name);
    if (!text) return undefined;
    const { node: owner, ...data } = JSON.parse(text);
    return owner === node.id ? (data as T) : undefined;
  } catch {
    return undefined;
  }
}
export const remember = (node: BaseNode, name: string, data: object) =>
  node.setPluginData(name, JSON.stringify({ ...data, node: node.id }));

const BLENDS: Record<string, FigNode['blend']> = {
  DARKEN: 'darken',
  MULTIPLY: 'multiply',
  LINEAR_BURN: 'color-burn',
  COLOR_BURN: 'color-burn',
  LIGHTEN: 'lighten',
  SCREEN: 'screen',
  LINEAR_DODGE: 'color-dodge',
  COLOR_DODGE: 'color-dodge',
  OVERLAY: 'overlay',
  SOFT_LIGHT: 'soft-light',
  HARD_LIGHT: 'hard-light',
  DIFFERENCE: 'difference',
  EXCLUSION: 'exclusion',
  HUE: 'hue',
  SATURATION: 'saturation',
  COLOR: 'color',
  LUMINOSITY: 'luminosity',
};
const ANCHORS = {
  MIN: 'start',
  CENTER: 'center',
  MAX: 'end',
  STRETCH: 'stretch',
  SCALE: 'scale',
} as const;
const SIZING = { FIXED: 'fixed', HUG: 'hug', FILL: 'fill' } as const;
const ALIGN = {
  MIN: 'start',
  CENTER: 'center',
  MAX: 'end',
  BASELINE: 'baseline',
} as const;

type Container = FrameNode | ComponentNode | InstanceNode;
const isContainer = (node: BaseNode): node is Container =>
  node.type === 'FRAME' ||
  node.type === 'COMPONENT' ||
  node.type === 'INSTANCE';
type Shape =
  | RectangleNode
  | EllipseNode
  | PolygonNode
  | StarNode
  | VectorNode
  | LineNode
  | BooleanOperationNode;
const SHAPES = [
  'RECTANGLE',
  'ELLIPSE',
  'POLYGON',
  'STAR',
  'VECTOR',
  'LINE',
  'BOOLEAN_OPERATION',
];
const isShape = (node: SceneNode): node is Shape => SHAPES.includes(node.type);

interface Around {
  /** From the frame that Figma measures in to the parent in our tree. */
  above: M;
  /** The parent is an auto layout frame. */
  flows: boolean;
  /** Inside an instance. */
  part: boolean;
}

/** The node of the component that a layer in an instance follows. */
export function partOf(id: string): string | undefined {
  if (id.charAt(0) !== 'I') return undefined;
  const rest = id.split(';').slice(1);
  if (!rest.length) return undefined;
  return rest.length > 1 ? `I${rest.join(';')}` : rest[0];
}

export class Reader {
  /** Pictures by the name used for them in the tree. */
  readonly images = new Map<string, () => Promise<Uint8Array>>();
  readonly components = new Map<string, FigComponent>();
  readonly variables = new Map<string, FigVariable>();
  private count = 0;

  constructor(
    /** The digest of an image that is already known. Others keep Figma's hash
     * until the plugin's window has the bytes. */
    private readonly digest: (hash: string) => string = (hash) => hash,
    private readonly check: () => void = () => undefined,
  ) {}

  async page(root: SceneNode): Promise<FigPage> {
    const { width: w, height: h } = root;
    const node = await this.node(root, {
      above: invert(fromTransform(root.relativeTransform)),
      flows: false,
      part: false,
    });
    const link = memory<NonNullable<FigPage['link']>>(root, 'calqo-page');
    return {
      node: { ...node, matrix: HOME },
      width: Math.max(0.01, w),
      height: Math.max(0.01, h),
      ...(link ? { link } : {}),
    };
  }

  private async variable(
    alias: VariableAlias | undefined,
    consumer: SceneNode,
  ): Promise<string | undefined> {
    if (!alias) return undefined;
    if (this.variables.has(alias.id)) return alias.id;
    const found = await figma.variables.getVariableByIdAsync(alias.id);
    if (!found) return undefined;
    const { value } = found.resolveForConsumer(consumer);
    const simple =
      typeof value === 'number'
        ? value
        : typeof value === 'object' && 'r' in value
          ? share('a' in value ? value.a : 1) === 1
            ? hex(value)
            : null
          : null;
    if (simple === null) return undefined;
    let link: string | undefined;
    try {
      link = found.getPluginData('calqo') || undefined;
    } catch {
      // Variables from a library cannot be read this far.
    }
    this.variables.set(alias.id, {
      id: alias.id,
      name: found.name,
      value: simple,
      ...(link ? { link } : {}),
    });
    return alias.id;
  }

  /** Visible paints, bottom first. Null when one has no equal in the package. */
  private async paints(
    list: readonly Paint[] | symbol,
    node: SceneNode,
  ): Promise<{ paints: FigPaint[]; whole: boolean }> {
    const paints: FigPaint[] = [];
    let whole = true;
    if (typeof list === 'symbol') return { paints, whole: false };
    for (const paint of list) {
      if (paint.visible === false) continue;
      const opacity = share(paint.opacity);
      if (paint.blendMode && paint.blendMode !== 'NORMAL') whole = false;
      if (paint.type === 'SOLID') {
        const variable = await this.variable(paint.boundVariables?.color, node);
        paints.push({
          type: 'solid',
          color: hex(paint.color),
          opacity,
          ...(variable ? { variable } : {}),
        });
      } else if (
        paint.type === 'GRADIENT_LINEAR' ||
        paint.type === 'GRADIENT_RADIAL' ||
        paint.type === 'GRADIENT_ANGULAR' ||
        paint.type === 'GRADIENT_DIAMOND'
      )
        paints.push({
          type: 'gradient',
          shape: paint.type.slice(9).toLowerCase() as 'linear',
          transform: fromTransform(paint.gradientTransform),
          stops: paint.gradientStops.map(({ position, color }) => ({
            offset: share(position),
            color: hex(color),
            opacity: share(color.a),
          })),
          opacity,
        });
      else if (paint.type === 'IMAGE' && paint.imageHash) {
        const { imageHash } = paint;
        const image = this.digest(imageHash);
        const { filters, rotation } = paint;
        if (
          (filters && Object.values(filters).some((value) => value)) ||
          rotation
        )
          whole = false;
        this.images.set(image, async () => {
          const found = figma.getImageByHash(imageHash);
          if (!found) throw new Error('Missing image');
          return found.getBytesAsync();
        });
        paints.push({
          type: 'image',
          image,
          fit: paint.scaleMode.toLowerCase() as 'fill',
          ...(paint.scaleMode === 'CROP' && paint.imageTransform
            ? { transform: fromTransform(paint.imageTransform) }
            : {}),
          ...(paint.scaleMode === 'TILE' && paint.scalingFactor
            ? { scale: Math.min(1000, Math.max(0.001, paint.scalingFactor)) }
            : {}),
          opacity,
        });
      } else whole = false;
    }
    return { paints, whole };
  }

  private async stroke(
    node: SceneNode & MinimalStrokesMixin,
  ): Promise<{ stroke?: FigStroke; whole: boolean }> {
    const { paints, whole } = await this.paints(node.strokes, node);
    if (!paints.length) return { whole };
    const sides =
      'strokeTopWeight' in node
        ? ([
            node.strokeTopWeight,
            node.strokeRightWeight,
            node.strokeBottomWeight,
            node.strokeLeftWeight,
          ] as [number, number, number, number])
        : undefined;
    const uneven = sides && sides.some((side) => side !== sides[0]);
    const weight =
      typeof node.strokeWeight === 'number'
        ? node.strokeWeight
        : sides
          ? Math.max(...sides)
          : 1;
    if (!(weight > 0)) return { whole };
    const cap = 'strokeCap' in node ? node.strokeCap : 'NONE';
    const plain = ['NONE', 'ROUND', 'SQUARE'].includes(String(cap));
    const join =
      typeof node.strokeJoin === 'string' ? node.strokeJoin : 'MITER';
    return {
      whole: whole && (plain || typeof cap === 'symbol'),
      stroke: {
        paints,
        weight,
        align: node.strokeAlign.toLowerCase() as 'center',
        ...(node.dashPattern.length ? { dash: [...node.dashPattern] } : {}),
        ...(cap === 'ROUND' || cap === 'SQUARE'
          ? { cap: cap.toLowerCase() as 'round' }
          : {}),
        ...(join !== 'MITER' ? { join: join.toLowerCase() as 'round' } : {}),
        ...(uneven ? { sides } : {}),
      },
    };
  }

  private effects(node: SceneNode): FigEffect[] {
    if (!('effects' in node)) return [];
    return node.effects
      .filter((effect) => effect.visible)
      .map((effect): FigEffect => {
        if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW')
          return {
            type:
              effect.type === 'DROP_SHADOW' ? 'drop-shadow' : 'inner-shadow',
            x: effect.offset.x,
            y: effect.offset.y,
            blur: effect.radius,
            ...(effect.spread ? { spread: effect.spread } : {}),
            color: hex(effect.color),
            opacity: share(effect.color.a),
          };
        if (effect.type === 'LAYER_BLUR' && effect.blurType !== 'PROGRESSIVE')
          return { type: 'layer-blur', blur: effect.radius };
        return {
          type: effect.type === 'BACKGROUND_BLUR' ? 'background-blur' : 'other',
          blur: 'radius' in effect ? Number(effect.radius) || 0 : 0,
        };
      });
  }

  private matrixOf(node: SceneNode, around: Around): M {
    return multiply(around.above, fromTransform(node.relativeTransform));
  }

  private base(node: SceneNode, around: Around, notes: NoteList) {
    const inFlow =
      around.flows &&
      !('layoutPositioning' in node && node.layoutPositioning === 'ABSOLUTE');
    const holds = 'children' in node;
    let blend: FigNode['blend'];
    if ('blendMode' in node) {
      blend = BLENDS[node.blendMode];
      if (/^LINEAR_/.test(node.blendMode))
        notes.push({ code: 'blendMode', detail: node.blendMode.toLowerCase() });
      if (holds && node.blendMode === 'NORMAL') blend = 'normal';
    }
    const effects = this.effects(node);
    const opacity = 'opacity' in node ? share(node.opacity) : 1;
    if ('reactions' in node && node.reactions.length)
      notes.push({ code: 'prototype' });
    const link = around.part ? undefined : memory<FigLink>(node, 'calqo');
    const part = around.part ? partOf(node.id) : undefined;
    const { id, name, visible, locked, width: w, height: h } = node;
    return {
      id,
      name,
      ...(visible ? {} : { hidden: true as const }),
      ...(locked ? { locked: true as const } : {}),
      ...(opacity < 1 ? { opacity } : {}),
      ...(blend ? { blend } : {}),
      ...('isMask' in node && node.isMask
        ? { mask: node.maskType.toLowerCase() as 'alpha' }
        : {}),
      matrix: this.matrixOf(node, around),
      w,
      h,
      ...(effects.length ? { effects } : {}),
      ...('constraints' in node && !inFlow
        ? {
            constraints: [
              ANCHORS[node.constraints.horizontal],
              ANCHORS[node.constraints.vertical],
            ] as NonNullable<FigNode['constraints']>,
          }
        : {}),
      ...(around.flows
        ? {
            item: inFlow
              ? 'layoutSizingHorizontal' in node
                ? {
                    width: SIZING[node.layoutSizingHorizontal] ?? 'fixed',
                    height: SIZING[node.layoutSizingVertical] ?? 'fixed',
                  }
                : { width: 'fixed' as const, height: 'fixed' as const }
              : { absolute: true as const },
          }
        : {}),
      ...(part ? { part } : {}),
      ...(notes.length ? { notes } : {}),
      ...(link ? { link } : {}),
    };
  }

  /** The node as a picture, with everything that is drawn on it. */
  private picture(
    node: SceneNode,
    around: Around,
    notes: NoteList,
  ): FigNode | null {
    const { absoluteBoundingBox: box } = node;
    const drawn =
      ('absoluteRenderBounds' in node && node.absoluteRenderBounds) || box;
    if (!box || !drawn || !('exportAsync' in node)) return null;
    notes.push({ code: 'unsupported', detail: node.type.toLowerCase() });
    const image = `export:${this.count++}`;
    this.images.set(image, () =>
      node.exportAsync({
        format: 'PNG',
        constraint: { type: 'SCALE', value: 2 },
      }),
    );
    const {
      matrix: m,
      effects: _,
      opacity: __,
      ...base
    } = this.base(node, around, notes);
    // The picture is upright, so it goes where the turned box begins.
    const xs = [0, m[0] * base.w, m[2] * base.h, m[0] * base.w + m[2] * base.h];
    const ys = [0, m[1] * base.w, m[3] * base.h, m[1] * base.w + m[3] * base.h];
    return {
      ...base,
      type: 'picture',
      matrix: [
        1,
        0,
        0,
        1,
        m[4] + Math.min(...xs) + drawn.x - box.x,
        m[5] + Math.min(...ys) + drawn.y - box.y,
      ],
      w: drawn.width,
      h: drawn.height,
      image,
    };
  }

  private geometry(
    node: Shape,
  ): Extract<FigNode, { type: 'shape' }>['geometry'] | null {
    if (node.type === 'RECTANGLE') {
      const radii = radiiOf(node);
      return { kind: 'rect', ...(radii ? { radii } : {}) };
    }
    if (node.type === 'ELLIPSE') {
      const { startingAngle, endingAngle, innerRadius } = node.arcData;
      const full = Math.abs(endingAngle - startingAngle) >= 2 * Math.PI - 1e-4;
      if (full && !innerRadius) return { kind: 'ellipse' };
    }
    if (node.type === 'LINE')
      return {
        kind: 'path',
        paths: [{ rule: 'nonzero', data: `M 0 0 L ${node.width} 0` }],
      };
    const list = node.type === 'VECTOR' ? node.vectorPaths : node.fillGeometry;
    const paths = list
      .filter((path) => path.data)
      .map(({ windingRule, data }) => ({
        rule:
          windingRule === 'EVENODD'
            ? ('evenodd' as const)
            : ('nonzero' as const),
        data,
      }));
    if (paths.length) return { kind: 'path', paths };
    if (node.type !== 'POLYGON' && node.type !== 'STAR') return null;
    // Without a fill there may be no outline to read.
    const star = node.type === 'STAR';
    const count = node.pointCount * (star ? 2 : 1);
    const { width: w, height: h } = node;
    let data = '';
    for (let i = 0; i < count; i++) {
      const r = star && i % 2 ? node.innerRadius : 1;
      const angle = (2 * Math.PI * i) / count - Math.PI / 2;
      data += `${i ? 'L' : 'M'} ${(w / 2) * (1 + r * Math.cos(angle))} ${(h / 2) * (1 + r * Math.sin(angle))} `;
    }
    return { kind: 'path', paths: [{ rule: 'nonzero', data: `${data}Z` }] };
  }

  private async text(
    node: TextNode,
    around: Around,
    notes: NoteList,
  ): Promise<FigNode | null> {
    const segments: FigSegment[] = [];
    const found = node.getStyledTextSegments([
      'fontName',
      'fontSize',
      'fontWeight',
      'letterSpacing',
      'lineHeight',
      'textDecoration',
      'textCase',
      'fills',
      'listOptions',
      'textStyleId',
    ]);
    for (const run of found) {
      const { paints, whole } = await this.paints(run.fills, node);
      if (!whole) return this.picture(node, around, notes);
      const { fontSize: size, letterSpacing, lineHeight, textCase } = run;
      const spacing =
        letterSpacing.unit === 'PERCENT'
          ? (letterSpacing.value / 100) * size
          : letterSpacing.value;
      const style = run.textStyleId
        ? await figma.getStyleByIdAsync(run.textStyleId)
        : null;
      const kind = {
        ORIGINAL: undefined,
        UPPER: 'upper',
        LOWER: 'lower',
        TITLE: 'title',
        SMALL_CAPS: 'small-caps',
        SMALL_CAPS_FORCED: 'small-caps',
      }[textCase] as FigSegment['case'];
      segments.push({
        text: run.characters,
        family: run.fontName.family,
        weight: run.fontWeight || 400,
        ...(/italic|oblique/i.test(run.fontName.style)
          ? { italic: true as const }
          : {}),
        size,
        ...(spacing ? { spacing } : {}),
        ...(lineHeight.unit === 'AUTO'
          ? {}
          : {
              leading:
                lineHeight.unit === 'PERCENT'
                  ? (lineHeight.value / 100) * size
                  : lineHeight.value,
            }),
        ...(run.textDecoration === 'UNDERLINE' ||
        run.textDecoration === 'STRIKETHROUGH'
          ? { decoration: run.textDecoration.toLowerCase() as 'underline' }
          : {}),
        ...(kind ? { case: kind } : {}),
        ...(run.listOptions && run.listOptions.type !== 'NONE'
          ? { list: run.listOptions.type.toLowerCase() as 'ordered' }
          : {}),
        fills: paints,
        ...(style ? { style: { id: style.id, name: style.name } } : {}),
      });
    }
    const { stroke, whole } = await this.stroke(node);
    if (!whole) return this.picture(node, around, notes);
    const paragraph = Number(node.paragraphSpacing) || 0;
    const valign = {
      TOP: undefined,
      CENTER: 'middle' as const,
      BOTTOM: 'bottom' as const,
    }[node.textAlignVertical];
    return {
      ...this.base(node, around, notes),
      type: 'text',
      segments,
      align: {
        LEFT: 'left' as const,
        CENTER: 'center' as const,
        RIGHT: 'right' as const,
        JUSTIFIED: 'justify' as const,
      }[node.textAlignHorizontal],
      ...(valign ? { valign } : {}),
      resize:
        node.textAutoResize === 'TRUNCATE' || node.textTruncation === 'ENDING'
          ? 'truncate'
          : node.textAutoResize === 'WIDTH_AND_HEIGHT'
            ? 'both'
            : node.textAutoResize === 'HEIGHT'
              ? 'height'
              : 'none',
      ...(paragraph > 0 ? { paragraph } : {}),
      ...(stroke ? { stroke } : {}),
    };
  }

  private async frame(
    node: Container,
    around: Around,
    notes: NoteList,
  ): Promise<FigFrame> {
    if (node.layoutGrids.length) notes.push({ code: 'layoutGrid' });
    if ('detachedInfo' in node && node.detachedInfo)
      notes.push({ code: 'detached' });
    let component: FigFrame['component'];
    let part = around.part;
    if (node.type === 'INSTANCE') {
      const main = await node.getMainComponentAsync();
      if (main) {
        await this.define(main);
        component = { id: main.id };
        if (main.remote) notes.push({ code: 'remoteComponent' });
        if (main.parent?.type === 'COMPONENT_SET')
          notes.push({ code: 'variant', detail: main.parent.name });
      }
      part = true;
    } else if (node.type === 'COMPONENT') {
      await this.define(node);
      component = { id: node.id, main: true };
    }
    const { paints: fills, whole } = await this.paints(node.fills, node);
    const line = await this.stroke(node);
    if (!whole || !line.whole)
      notes.push({ code: 'fillLost', detail: node.name });
    const flows = node.layoutMode !== 'NONE';
    const radii = radiiOf(node);
    let layout: FigFrame['layout'];
    if (flows) {
      const { boundVariables: bound } = node;
      const sides = [
        bound?.paddingTop,
        bound?.paddingRight,
        bound?.paddingBottom,
        bound?.paddingLeft,
      ];
      const gapVariable = await this.variable(bound?.itemSpacing, node);
      const paddingVariable = sides.every(
        (side) => side && side.id === sides[0]!.id,
      )
        ? await this.variable(sides[0], node)
        : undefined;
      layout = {
        direction:
          node.layoutMode === 'GRID'
            ? 'grid'
            : node.layoutWrap === 'WRAP'
              ? 'wrap'
              : (node.layoutMode.toLowerCase() as 'vertical'),
        gap: node.itemSpacing,
        padding: [
          node.paddingTop,
          node.paddingRight,
          node.paddingBottom,
          node.paddingLeft,
        ],
        align: ALIGN[node.counterAxisAlignItems],
        justify:
          node.primaryAxisAlignItems === 'MIN' ||
          node.primaryAxisAlignItems === 'CENTER' ||
          node.primaryAxisAlignItems === 'MAX'
            ? ALIGN[node.primaryAxisAlignItems]
            : 'between',
        width: SIZING[node.layoutSizingHorizontal] ?? 'fixed',
        height: SIZING[node.layoutSizingVertical] ?? 'fixed',
        ...(gapVariable ? { gapVariable } : {}),
        ...(paddingVariable ? { paddingVariable } : {}),
      };
    }
    const children = await this.list(node.children, {
      above: HOME,
      flows,
      part,
    });
    return {
      ...this.base(node, around, notes),
      type: 'frame',
      fills,
      ...(line.stroke ? { stroke: line.stroke } : {}),
      ...(radii ? { radii } : {}),
      ...(node.clipsContent ? { clip: true as const } : {}),
      ...(layout ? { layout } : {}),
      ...(component ? { component } : {}),
      children,
    };
  }

  private async define(main: ComponentNode) {
    if (this.components.has(main.id)) return;
    const { id, parent } = main;
    const name =
      parent?.type === 'COMPONENT_SET'
        ? `${parent.name} ${main.name}`
        : main.name;
    const link = memory<NonNullable<FigComponent['link']>>(
      main,
      'calqo-component',
    );
    // Taken before its content is read, or a component would read itself.
    const entry: FigComponent = {
      id,
      name,
      node: undefined as unknown as FigNode,
      ...(link ? { link } : {}),
    };
    this.components.set(id, entry);
    const frame = await this.frame(
      main,
      {
        above: invert(fromTransform(main.relativeTransform)),
        flows: false,
        part: false,
      },
      [],
    );
    const { component: _, ...node } = frame;
    entry.node = { ...node, matrix: HOME };
  }

  private async list(
    nodes: readonly SceneNode[],
    around: Around,
  ): Promise<FigNode[]> {
    const out: FigNode[] = [];
    for (const node of nodes) {
      // Slices show nothing.
      if (node.type === 'SLICE') continue;
      const made = await this.node(node, around).catch((error) => {
        if (error instanceof Unreadable) return null;
        throw error;
      });
      if (made) out.push(made);
    }
    return out;
  }

  private async node(node: SceneNode, around: Around): Promise<FigNode> {
    this.check();
    const notes: NoteList = [];
    let made: FigNode | null;
    if (isContainer(node)) made = await this.frame(node, around, notes);
    else if (node.type === 'GROUP') {
      // Figma measures what is in a group from the frame around it.
      const children = await this.list(node.children, {
        above: invert(fromTransform(node.relativeTransform)),
        flows: false,
        part: around.part,
      });
      made = { ...this.base(node, around, notes), type: 'group', children };
    } else if (node.type === 'TEXT')
      made = await this.text(node, around, notes);
    else if (isShape(node)) {
      const geometry = this.geometry(node);
      const { paints, whole } = await this.paints(node.fills, node);
      const line = await this.stroke(node);
      made =
        geometry && whole && line.whole
          ? {
              ...this.base(node, around, notes),
              type: 'shape',
              geometry,
              fills: node.type === 'LINE' ? [] : paints,
              ...(line.stroke ? { stroke: line.stroke } : {}),
            }
          : this.picture(node, around, notes);
    } else made = this.picture(node, around, notes);
    if (!made) throw new Unreadable();
    return made;
  }
}

export class Unreadable extends Error {}

function radiiOf(
  node: RectangleCornerMixin,
): [number, number, number, number] | undefined {
  const { topLeftRadius, topRightRadius, bottomRightRadius, bottomLeftRadius } =
    node;
  const radii: [number, number, number, number] = [
    topLeftRadius,
    topRightRadius,
    bottomRightRadius,
    bottomLeftRadius,
  ];
  return radii.some((r) => r > 0) ? radii : undefined;
}
