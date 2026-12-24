import type {
  FigComponent,
  FigEffect,
  FigFrame,
  FigManifest,
  FigNode,
  FigPaint,
  FigSegment,
  FigStroke,
  FigText,
} from '@/editor/figma/format';
import { canonical, hashNodes, revisionOf } from '@/editor/figma/hash';
import {
  HOME,
  multiply,
  partOf,
  Reader,
  remember,
  toTransform,
  type Matrix,
} from './read';

/** Builds a package from Calqo on a new page. This runs in Figma's sandbox,
 * see `read.ts`. */

export interface BuildReport {
  frames: number;
  /** Font families that Figma does not have here. */
  fonts: string[];
  /** Components whose copy could not be an instance. */
  plain: string[];
}

const GAP = 100;
/** Figma has no smaller nodes. */
const LEAST = 0.01;
type Part = FigNode & { children?: FigNode[] };

const rgb = (color: string): RGB => ({
  r: parseInt(color.slice(1, 3), 16) / 255,
  g: parseInt(color.slice(3, 5), 16) / 255,
  b: parseInt(color.slice(5, 7), 16) / 255,
});
const BLENDS: Record<string, BlendMode> = {
  normal: 'NORMAL',
  multiply: 'MULTIPLY',
  screen: 'SCREEN',
  overlay: 'OVERLAY',
  darken: 'DARKEN',
  lighten: 'LIGHTEN',
  'color-dodge': 'COLOR_DODGE',
  'color-burn': 'COLOR_BURN',
  'hard-light': 'HARD_LIGHT',
  'soft-light': 'SOFT_LIGHT',
  difference: 'DIFFERENCE',
  exclusion: 'EXCLUSION',
  hue: 'HUE',
  saturation: 'SATURATION',
  color: 'COLOR',
  luminosity: 'LUMINOSITY',
};
const ANCHORS = {
  start: 'MIN',
  center: 'CENTER',
  end: 'MAX',
  stretch: 'STRETCH',
  scale: 'SCALE',
} as const;
const SIZING = { fixed: 'FIXED', hug: 'HUG', fill: 'FILL' } as const;
const ALIGN = {
  start: 'MIN',
  center: 'CENTER',
  end: 'MAX',
  baseline: 'BASELINE',
} as const;

/** The names that foundries give to weights. */
const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/, 100],
  [/(extra|ultra) ?light/, 200],
  [/light/, 300],
  [/medium/, 500],
  [/(semi|demi) ?bold/, 600],
  [/(extra|ultra) ?bold/, 800],
  [/black|heavy/, 900],
  [/bold/, 700],
];
export function weightOf(style: string): number {
  const name = style.toLowerCase();
  const found = WEIGHTS.filter(([pattern]) => pattern.test(name))[0];
  return found ? found[1] : 400;
}

/** The top left corner of the box around an outline. */
export function pathStart(data: string): { x: number; y: number } {
  const parts =
    data.match(/[MLQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  const steps: { op: string; at: number[] }[] = [];
  for (const part of parts)
    if (/^[MLQCZ]$/i.test(part)) steps.push({ op: part.toUpperCase(), at: [] });
    else if (steps.length) steps[steps.length - 1].at.push(Number(part));
  const xs: number[] = [];
  const ys: number[] = [];
  let last = [0, 0];
  for (const { op, at } of steps) {
    const count = { M: 2, L: 2, Q: 4, C: 6, Z: 0 }[op]!;
    for (let i = 0; count && i + count <= at.length; i += count) {
      const points = [...last, ...at.slice(i, i + count)];
      last = points.slice(-2);
      [xs, ys].forEach((out, axis) => {
        const p = points.filter((_, k) => k % 2 === axis);
        out.push(p[p.length - 1]);
        for (const t of turns(p)) if (t > 0 && t < 1) out.push(pointAt(p, t));
      });
    }
  }
  let [x, y] = [Infinity, Infinity];
  for (const n of xs) x = Math.min(x, n);
  for (const n of ys) y = Math.min(y, n);
  return xs.length ? { x, y } : { x: 0, y: 0 };
}
function pointAt(p: number[], t: number): number {
  if (p.length === 1) return p[0];
  return pointAt(
    p.slice(1).map((n, i) => p[i] + (n - p[i]) * t),
    t,
  );
}
/** Where a curve turns around on one axis. */
function turns(p: number[]): number[] {
  if (p.length === 3) return [(p[0] - p[1]) / (p[0] - 2 * p[1] + p[2])];
  if (p.length !== 4) return [];
  const a = p[3] - 3 * p[2] + 3 * p[1] - p[0];
  const b = 2 * (p[2] - 2 * p[1] + p[0]);
  const c = p[1] - p[0];
  if (Math.abs(a) < 1e-9) return b ? [-c / b] : [];
  const root = Math.sqrt(b * b - 4 * a * c);
  return root >= 0 ? [(-b + root) / (2 * a), (-b - root) / (2 * a)] : [];
}

type Holder = BaseNode & ChildrenMixin;
interface Place {
  parent: Holder;
  /** The parent is an auto layout frame. */
  flows: boolean;
}

class Builder {
  readonly report: BuildReport = { frames: 0, fonts: [], plain: [] };
  /** Taken away again when something fails. */
  readonly made: { remove(): void }[] = [];
  private readonly images = new Map<string, string>();
  readonly digests = new Map<string, string>();
  private readonly variables = new Map<string, Variable>();
  private readonly fonts = new Map<string, FontName>();
  private readonly styles = new Map<string, TextStyle>();
  readonly components = new Map<string, ComponentNode>();
  /** Which node of the package a built node of a component shows. */
  private readonly parts = new Map<string, FigNode>();
  private readonly links: [SceneNode, NonNullable<FigNode['link']>][] = [];
  private inComponent = false;
  private besides = 0;

  constructor(
    private readonly manifest: FigManifest,
    private readonly bytes: Map<string, Uint8Array>,
    private readonly page: PageNode,
    private readonly check: () => void,
  ) {}

  // --- What is loaded before anything is drawn -----------------------------

  prepareImages() {
    this.bytes.forEach((bytes, digest) => {
      const { hash } = figma.createImage(bytes);
      this.images.set(digest, hash);
      this.digests.set(hash, digest);
    });
  }

  async prepareFonts() {
    const segments: FigSegment[] = [];
    const visit = (node: FigNode) => {
      if (node.type === 'text') segments.push(...node.segments);
      if ('children' in node) node.children.forEach(visit);
    };
    this.manifest.pages.forEach(({ node }) => visit(node));
    this.manifest.components.forEach(({ node }) => visit(node));
    if (!segments.length) return;
    const families = new Map<string, FontName[]>();
    for (const { fontName } of await figma.listAvailableFontsAsync()) {
      const key = fontName.family.toLowerCase();
      families.set(key, [...(families.get(key) || []), fontName]);
    }
    const missing = new Set<string>();
    for (const segment of segments) {
      const key = faceKey(segment);
      if (this.fonts.has(key)) continue;
      let faces = families.get(segment.family.toLowerCase());
      if (!faces) {
        missing.add(segment.family);
        faces = families.get('inter') || [
          { family: 'Inter', style: 'Regular' },
        ];
      }
      const score = ({ style }: FontName) =>
        (/italic|oblique/i.test(style) === !!segment.italic ? 0 : 10_000) +
        Math.abs(weightOf(style) - segment.weight) +
        // "Condensed Bold" is a poorer match than "Bold".
        (/condensed|narrow|extended|expanded|display|caption/i.test(style)
          ? 50
          : 0);
      const best = faces.reduce((a, b) => (score(b) < score(a) ? b : a));
      await figma.loadFontAsync(best);
      this.fonts.set(key, best);
    }
    this.report.fonts = Array.from(missing);
  }

  async prepareVariables() {
    const wanted = this.manifest.variables;
    if (!wanted.length) return;
    const collections =
      await figma.variables.getLocalVariableCollectionsAsync();
    let collection = collections.filter(({ name }) => name === 'Calqo')[0];
    const known = await figma.variables.getLocalVariablesAsync();
    const names = new Set(
      known
        .filter((v) => collection && v.variableCollectionId === collection.id)
        .map((v) => v.name),
    );
    for (const { id, name, value, link } of wanted) {
      const type = typeof value === 'number' ? 'FLOAT' : 'COLOR';
      const same = known.filter((v) => {
        if (v.resolvedType !== type || v.getPluginData('calqo') !== link)
          return false;
        const modes = Object.values(v.valuesByMode);
        return modes.every((now) =>
          typeof value === 'number'
            ? now === value
            : typeof now === 'object' &&
              'r' in now &&
              canonical([now.r, now.g, now.b]) ===
                canonical(Object.values(rgb(value))),
        );
      })[0];
      if (same) {
        this.variables.set(id, same);
        continue;
      }
      if (!collection) {
        collection = figma.variables.createVariableCollection('Calqo');
        this.made.push(collection);
      }
      const plain = name.replace(/[.{}]/g, ' ').trim() || 'Variable';
      let free = plain;
      for (let i = 2; names.has(free); i++) free = `${plain} ${i}`;
      names.add(free);
      const made = figma.variables.createVariable(free, collection, type);
      this.made.push(made);
      made.setValueForMode(
        collection.defaultModeId,
        typeof value === 'number' ? value : rgb(value),
      );
      if (link) made.setPluginData('calqo', link);
      this.variables.set(id, made);
    }
  }

  private async styleOf(segment: FigSegment, font: FontName) {
    const { style } = segment;
    if (!style) return null;
    const found = this.styles.get(style.id);
    if (found) return found;
    const look = {
      fontName: font,
      fontSize: segment.size,
      letterSpacing: { unit: 'PIXELS' as const, value: segment.spacing || 0 },
      lineHeight: leadingOf(segment),
      textDecoration: decorationOf(segment),
    };
    const known = (await figma.getLocalTextStylesAsync()).filter(
      (entry) =>
        entry.name === style.name &&
        canonical([
          entry.fontName,
          entry.fontSize,
          entry.letterSpacing,
          entry.lineHeight,
          entry.textDecoration,
        ]) === canonical(Object.values(look)),
    )[0];
    const made = known || figma.createTextStyle();
    if (!known) {
      this.made.push(made);
      made.name = style.name || 'Calqo';
      Object.assign(made, look);
    }
    this.styles.set(style.id, made);
    return made;
  }

  // --- Looks ---------------------------------------------------------------

  private paints(list: FigPaint[]): Paint[] {
    return list.map((paint): Paint => {
      const { opacity } = paint;
      if (paint.type === 'solid') {
        const made: SolidPaint = {
          type: 'SOLID',
          color: rgb(paint.color),
          opacity,
        };
        const variable = paint.variable && this.variables.get(paint.variable);
        return variable
          ? figma.variables.setBoundVariableForPaint(made, 'color', variable)
          : made;
      }
      if (paint.type === 'gradient')
        return {
          type: `GRADIENT_${paint.shape.toUpperCase()}` as 'GRADIENT_LINEAR',
          gradientTransform: toTransform(paint.transform),
          gradientStops: paint.stops.map((stop) => ({
            position: stop.offset,
            color: { ...rgb(stop.color), a: stop.opacity },
          })),
          opacity,
        };
      const imageHash = this.images.get(paint.image);
      if (!imageHash) throw new Error('A picture is missing in the file.');
      return {
        type: 'IMAGE',
        scaleMode: paint.fit.toUpperCase() as 'FILL',
        imageHash,
        ...(paint.fit === 'crop'
          ? { imageTransform: toTransform(paint.transform || HOME) }
          : {}),
        ...(paint.fit === 'tile' ? { scalingFactor: paint.scale || 1 } : {}),
        opacity,
      };
    });
  }

  private stroke(
    node: MinimalStrokesMixin | (MinimalStrokesMixin & IndividualStrokesMixin),
    stroke: FigStroke | undefined,
  ) {
    if (!stroke) return;
    node.strokes = this.paints(stroke.paints);
    node.strokeWeight = stroke.weight;
    node.strokeAlign = stroke.align.toUpperCase() as 'CENTER';
    if (stroke.dash) node.dashPattern = stroke.dash;
    if (stroke.join) node.strokeJoin = stroke.join.toUpperCase() as 'ROUND';
    if (stroke.cap && stroke.cap !== 'butt' && 'strokeCap' in node)
      (node as VectorNode).strokeCap = stroke.cap.toUpperCase() as 'ROUND';
    if (stroke.sides && 'strokeTopWeight' in node)
      [
        node.strokeTopWeight,
        node.strokeRightWeight,
        node.strokeBottomWeight,
        node.strokeLeftWeight,
      ] = stroke.sides;
  }

  private effects(list: FigEffect[] = []): Effect[] {
    const out: Effect[] = [];
    for (const effect of list)
      if (effect.type === 'drop-shadow' || effect.type === 'inner-shadow')
        out.push({
          type: effect.type === 'drop-shadow' ? 'DROP_SHADOW' : 'INNER_SHADOW',
          color: { ...rgb(effect.color), a: effect.opacity },
          offset: { x: effect.x, y: effect.y },
          radius: effect.blur,
          spread: effect.spread || 0,
          visible: true,
          blendMode: 'NORMAL',
        });
      else if (effect.type !== 'other')
        out.push({
          type: effect.type === 'layer-blur' ? 'LAYER_BLUR' : 'BACKGROUND_BLUR',
          blurType: 'NORMAL',
          radius: effect.blur,
          visible: true,
        });
    return out;
  }

  /** Everything but size and place. */
  private dress(node: SceneNode, from: FigNode) {
    node.name = from.name || 'Layer';
    if ('opacity' in node)
      node.opacity = from.opacity === undefined ? 1 : from.opacity;
    if ('effects' in node && from.effects)
      node.effects = this.effects(from.effects);
    if ('blendMode' in node) {
      const holds = from.type === 'frame' || from.type === 'group';
      node.blendMode = from.blend
        ? BLENDS[from.blend]
        : holds
          ? 'PASS_THROUGH'
          : 'NORMAL';
    }
    if (from.mask && 'isMask' in node) {
      node.isMask = true;
      node.maskType = from.mask.toUpperCase() as 'ALPHA';
    }
    if (from.link && !this.inComponent) this.links.push([node, from.link]);
  }

  /** Size and place, once the node is where it belongs. */
  private place(
    node: SceneNode & LayoutMixin,
    from: FigNode,
    { flows }: Place,
    matrix: Matrix = from.matrix,
  ) {
    const { item } = from;
    const absolute = flows && !!item && !!item.absolute;
    if (absolute && 'layoutPositioning' in node)
      node.layoutPositioning = 'ABSOLUTE';
    if (!flows || absolute) {
      node.relativeTransform = toTransform(matrix);
      if (from.constraints && 'constraints' in node)
        node.constraints = {
          horizontal: ANCHORS[from.constraints[0]],
          vertical: ANCHORS[from.constraints[1]],
        };
    } else {
      const turn = -(Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI;
      if (Math.abs(turn) > 1e-3) node.rotation = turn;
      const own = from.type === 'frame' && from.layout;
      const allowed = (size: 'fixed' | 'hug' | 'fill' | undefined) =>
        SIZING[
          size === 'hug' && !own && from.type !== 'text'
            ? 'fixed'
            : size || 'fixed'
        ];
      if (item && 'layoutSizingHorizontal' in node) {
        node.layoutSizingHorizontal = allowed(item.width);
        node.layoutSizingVertical = allowed(item.height);
      }
    }
    if (from.hidden) node.visible = false;
    if (from.locked) node.locked = true;
  }

  // --- Nodes ---------------------------------------------------------------

  private async node(from: FigNode, at: Place): Promise<SceneNode> {
    this.check();
    const made = await this.make(from, at);
    if (this.inComponent) this.parts.set(made.id, from);
    return made;
  }

  private async make(from: FigNode, at: Place): Promise<SceneNode> {
    if (from.type === 'frame') {
      const instance = from.component && (await this.instance(from, at));
      if (instance) return instance;
      const frame = figma.createFrame();
      at.parent.appendChild(frame);
      await this.fill(frame, from, at);
      return frame;
    }
    if (from.type === 'group') return this.group(from, at);
    if (from.type === 'text') return this.text(from, at);
    if (from.type === 'shape' && from.geometry.kind === 'path') {
      const shape = figma.createVector();
      at.parent.appendChild(shape);
      // One box around all outlines.
      const { paths } = from.geometry;
      const box = pathStart(paths.map(({ data }) => data).join(' '));
      shape.vectorPaths = paths.map(({ rule, data }) => ({
        windingRule: rule === 'evenodd' ? 'EVENODD' : 'NONZERO',
        data: movePath(data, -box.x, -box.y),
      }));
      shape.fills = this.paints(from.fills);
      shape.strokes = [];
      this.stroke(shape, from.stroke);
      this.dress(shape, from);
      this.place(
        shape,
        from,
        at,
        multiply(from.matrix, [1, 0, 0, 1, box.x, box.y]),
      );
      return shape;
    }
    const round = from.type === 'shape' && from.geometry.kind === 'ellipse';
    const shape = round ? figma.createEllipse() : figma.createRectangle();
    at.parent.appendChild(shape);
    shape.resize(Math.max(LEAST, from.w), Math.max(LEAST, from.h));
    if (from.type === 'picture')
      shape.fills = this.paints([
        { type: 'image', image: from.image, fit: 'fill', opacity: 1 },
      ]);
    else {
      shape.fills = this.paints(from.fills);
      if (
        from.geometry.kind === 'rect' &&
        from.geometry.radii &&
        shape.type === 'RECTANGLE'
      )
        corners(shape, from.geometry.radii);
      this.stroke(shape, from.stroke);
    }
    this.dress(shape, from);
    this.place(shape, from, at);
    return shape;
  }

  private async fill(
    frame: FrameNode | ComponentNode,
    from: FigFrame,
    at: Place | null,
  ) {
    frame.resize(Math.max(LEAST, from.w), Math.max(LEAST, from.h));
    frame.fills = this.paints(from.fills);
    frame.clipsContent = !!from.clip;
    if (from.radii) corners(frame, from.radii);
    this.stroke(frame, from.stroke);
    this.dress(frame, from);
    const { layout } = from;
    if (layout && layout.direction !== 'grid') {
      frame.layoutMode =
        layout.direction === 'vertical' ? 'VERTICAL' : 'HORIZONTAL';
      if (layout.direction === 'wrap') frame.layoutWrap = 'WRAP';
      frame.itemSpacing = layout.gap;
      [
        frame.paddingTop,
        frame.paddingRight,
        frame.paddingBottom,
        frame.paddingLeft,
      ] = layout.padding;
      frame.counterAxisAlignItems = ALIGN[layout.align];
      frame.primaryAxisAlignItems =
        layout.justify === 'between' ? 'SPACE_BETWEEN' : ALIGN[layout.justify];
      const gap = layout.gapVariable && this.variables.get(layout.gapVariable);
      if (gap) frame.setBoundVariable('itemSpacing', gap);
      const pad =
        layout.paddingVariable && this.variables.get(layout.paddingVariable);
      if (pad)
        for (const side of [
          'paddingTop',
          'paddingRight',
          'paddingBottom',
          'paddingLeft',
        ] as const)
          frame.setBoundVariable(side, pad);
      // Without a parent to fill, a frame has a size of its own.
      const own = (size: 'fixed' | 'hug' | 'fill') =>
        size === 'hug' ? 'HUG' : 'FIXED';
      frame.layoutSizingHorizontal = own(layout.width);
      frame.layoutSizingVertical = own(layout.height);
    }
    const inside = { parent: frame, flows: frame.layoutMode !== 'NONE' };
    for (const child of from.children) await this.node(child, inside);
    // Content may have pushed a fixed side while it was added.
    if (inside.flows) {
      const { width, height } = frame;
      const w = layout!.width === 'hug' ? width : Math.max(LEAST, from.w);
      const h = layout!.height === 'hug' ? height : Math.max(LEAST, from.h);
      if (w !== width || h !== height) {
        frame.resize(w, h);
        if (layout!.width === 'hug') frame.layoutSizingHorizontal = 'HUG';
        if (layout!.height === 'hug') frame.layoutSizingVertical = 'HUG';
      }
    }
    if (at) this.place(frame, from, at);
  }

  /** A group takes its box from what is in it, so that is drawn first, on the
   * page, where no layout moves it. */
  private async group(
    from: Extract<FigNode, { type: 'group' }>,
    at: Place,
  ): Promise<SceneNode> {
    const nodes: SceneNode[] = [];
    const stage = { parent: this.page, flows: false };
    for (const child of from.children)
      nodes.push(
        await this.node(
          {
            ...child,
            matrix: multiply(from.matrix, child.matrix),
            item: undefined,
          } as FigNode,
          stage,
        ),
      );
    if (!nodes.length) {
      const frame = figma.createFrame();
      at.parent.appendChild(frame);
      frame.fills = [];
      this.dress(frame, from);
      this.place(frame, from, at);
      return frame;
    }
    const group = figma.group(nodes, this.page);
    const here = group.relativeTransform;
    at.parent.appendChild(group);
    this.dress(group, from);
    const [[a, c, e], [b, d, f]] = here;
    this.place(group, from, at, [a, b, c, d, e, f]);
    return group;
  }

  private async text(from: FigText, at: Place): Promise<TextNode> {
    const node = figma.createText();
    at.parent.appendChild(node);
    const faces = from.segments.map((s) => this.fonts.get(faceKey(s))!);
    if (faces.length) node.fontName = faces[0];
    node.characters = from.segments.map(({ text }) => text).join('');
    const { resize } = from;
    node.textAutoResize = 'NONE';
    node.resize(Math.max(LEAST, from.w), Math.max(LEAST, from.h));
    if (from.paragraph) node.paragraphSpacing = from.paragraph;
    let start = 0;
    for (const [i, segment] of from.segments.entries()) {
      const end = start + segment.text.length;
      if (end === start && from.segments.length > 1) continue;
      const whole = end - start === node.characters.length;
      const style = await this.styleOf(segment, faces[i]);
      if (whole) {
        // Also covers text that is still empty.
        node.fontSize = segment.size;
        node.lineHeight = leadingOf(segment);
        node.letterSpacing = { unit: 'PIXELS', value: segment.spacing || 0 };
        node.textDecoration = decorationOf(segment);
        if (style) await node.setTextStyleIdAsync(style.id);
        node.fills = this.paints(segment.fills);
      } else {
        node.setRangeFontName(start, end, faces[i]);
        node.setRangeFontSize(start, end, segment.size);
        node.setRangeLineHeight(start, end, leadingOf(segment));
        node.setRangeLetterSpacing(start, end, {
          unit: 'PIXELS',
          value: segment.spacing || 0,
        });
        node.setRangeTextDecoration(start, end, decorationOf(segment));
        if (style) await node.setRangeTextStyleIdAsync(start, end, style.id);
        node.setRangeFills(start, end, this.paints(segment.fills));
      }
      start = end;
    }
    node.textAlignHorizontal =
      from.align === 'justify'
        ? 'JUSTIFIED'
        : (from.align.toUpperCase() as 'LEFT');
    node.textAlignVertical = {
      top: 'TOP' as const,
      middle: 'CENTER' as const,
      bottom: 'BOTTOM' as const,
    }[from.valign || 'top'];
    this.stroke(node, from.stroke);
    if (resize === 'height') node.textAutoResize = 'HEIGHT';
    if (resize === 'both') node.textAutoResize = 'WIDTH_AND_HEIGHT';
    if (resize === 'truncate') node.textTruncation = 'ENDING';
    this.dress(node, from);
    this.place(node, from, at);
    return node;
  }

  // --- Components ----------------------------------------------------------

  private async define(entry: FigComponent): Promise<ComponentNode> {
    const found = this.components.get(entry.id);
    if (found) return found;
    const component = figma.createComponent();
    this.page.appendChild(component);
    this.components.set(entry.id, component);
    const before = this.inComponent;
    this.inComponent = true;
    try {
      await this.fill(component, entry.node as FigFrame, null);
    } finally {
      this.inComponent = before;
    }
    this.parts.set(component.id, entry.node);
    component.name = entry.name || 'Component';
    const right = this.manifest.pages.reduce((x, p) => x + p.width + GAP, 0);
    component.x = right;
    component.y = this.besides;
    this.besides += component.height + GAP;
    return component;
  }

  /** An instance with the differences of this copy. Null when Figma would show
   * it differently, so the copy is drawn as a frame. */
  private async instance(from: FigFrame, at: Place): Promise<SceneNode | null> {
    const entry = this.manifest.components.filter(
      ({ id }) => id === from.component!.id,
    )[0];
    if (!entry || entry.node.type !== 'frame') return null;
    const main = await this.define(entry);
    const instance = main.createInstance();
    at.parent.appendChild(instance);
    const own = new Map<string, FigNode>();
    const collect = (node: Part) => {
      if (node.part) own.set(node.part, node);
      (node.children || []).forEach(collect);
    };
    from.children.forEach(collect);
    const checks: [SceneNode, FigNode][] = [];
    const apply = async (node: SceneNode): Promise<boolean> => {
      const defined = this.parts.get(partOf(node.id) || '');
      if (!defined) return true;
      const now = own.get(defined.id);
      if (!now) {
        // Wrappers around a mask have no layer of their own.
        if (!(defined.link && defined.link.wrap)) return false;
      } else {
        own.delete(defined.id);
        if (now.type !== defined.type) return false;
        await this.override(node, defined, now);
        checks.push([node, now]);
      }
      if ('children' in node)
        for (const child of node.children)
          if (!(await apply(child))) return false;
      return true;
    };
    let same = true;
    for (const child of instance.children) same = (await apply(child)) && same;
    if (
      Math.abs(instance.width - from.w) > LEAST ||
      Math.abs(instance.height - from.h) > LEAST
    )
      instance.resize(Math.max(LEAST, from.w), Math.max(LEAST, from.h));
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    // Text and what grows with it is measured by Figma itself.
    same =
      same &&
      !own.size &&
      checks.every(
        ([node, now]) =>
          now.type === 'text' ||
          now.type === 'group' ||
          (now.type === 'shape' && now.geometry.kind === 'path') ||
          (now.type === 'frame' && !!now.layout) ||
          (near(node.width, now.w) &&
            near(node.height, now.h) &&
            (!!now.item ||
              (near(node.x, now.matrix[4]) && near(node.y, now.matrix[5])))),
      );
    if (!same) {
      instance.remove();
      if (this.report.plain.indexOf(from.name) < 0)
        this.report.plain.push(from.name);
      return null;
    }
    const root = entry.node;
    if (canonical(from.fills) !== canonical(root.fills))
      instance.fills = this.paints(from.fills);
    this.dress(instance, from);
    this.place(instance, from, at);
    return instance;
  }

  private async override(node: SceneNode, was: FigNode, now: FigNode) {
    const differs = (a: unknown, b: unknown) => canonical(a) !== canonical(b);
    if (!!was.hidden !== !!now.hidden) node.visible = !now.hidden;
    if (was.opacity !== now.opacity && 'opacity' in node)
      node.opacity = now.opacity === undefined ? 1 : now.opacity;
    if (differs(was.effects, now.effects) && 'effects' in node)
      node.effects = this.effects(now.effects);
    if (
      now.type === 'text' &&
      was.type === 'text' &&
      node.type === 'TEXT' &&
      differs(was.segments, now.segments)
    ) {
      node.characters = now.segments.map(({ text }) => text).join('');
      let start = 0;
      for (const segment of now.segments) {
        const end = start + segment.text.length;
        if (end > start) {
          node.setRangeFontName(start, end, this.fonts.get(faceKey(segment))!);
          node.setRangeFontSize(start, end, segment.size);
          node.setRangeLineHeight(start, end, leadingOf(segment));
          node.setRangeLetterSpacing(start, end, {
            unit: 'PIXELS',
            value: segment.spacing || 0,
          });
          node.setRangeTextDecoration(start, end, decorationOf(segment));
          node.setRangeFills(start, end, this.paints(segment.fills));
        }
        start = end;
      }
    }
    if (
      (now.type === 'shape' && was.type === 'shape') ||
      (now.type === 'frame' && was.type === 'frame')
    ) {
      if (differs(was.fills, now.fills) && 'fills' in node)
        node.fills = this.paints(now.fills);
      if (differs(was.stroke, now.stroke) && 'strokes' in node) {
        node.strokes = [];
        this.stroke(node, now.stroke);
      }
    }
    if (
      now.type === 'picture' &&
      was.type === 'picture' &&
      now.image !== was.image &&
      'fills' in node
    )
      node.fills = this.paints([
        { type: 'image', image: now.image, fit: 'fill', opacity: 1 },
      ]);
  }

  // --- The page ------------------------------------------------------------

  async build(): Promise<SceneNode[]> {
    const frames: SceneNode[] = [];
    let x = 0;
    for (const { node, width } of this.manifest.pages) {
      const frame = await this.node(
        { ...node, matrix: [1, 0, 0, 1, x, 0] },
        { parent: this.page, flows: false },
      );
      frames.push(frame);
      x += width + GAP;
    }
    this.report.frames = frames.length;
    return frames;
  }

  /** Read the page back and keep how it is now, so that a later transfer
   * knows what was changed here. */
  async remember(frames: SceneNode[]) {
    const reader = new Reader(
      (hash) => this.digests.get(hash) || hash,
      this.check,
    );
    const hashes = new Map<string, string>();
    for (const frame of frames) {
      const { node } = await reader.page(frame);
      hashNodes(node).forEach((hash, id) => hashes.set(id, hash));
    }
    for (const [node, link] of this.links)
      remember(node, 'calqo', { ...link, remote: hashes.get(node.id) });
    this.manifest.pages.forEach(({ link }, i) => {
      if (link) remember(frames[i], 'calqo-page', link);
    });
    for (const { id, link } of this.manifest.components) {
      const component = this.components.get(id);
      const read = component && reader.components.get(component.id);
      if (component && read && link)
        remember(component, 'calqo-component', {
          ...link,
          remote: revisionOf(read.node),
        });
    }
  }
}

const faceKey = ({ family, weight, italic }: FigSegment) =>
  `${family}/${weight}/${italic ? 1 : 0}`;
const leadingOf = ({ leading }: FigSegment): LineHeight =>
  leading === undefined ? { unit: 'AUTO' } : { unit: 'PIXELS', value: leading };
const decorationOf = ({ decoration }: FigSegment): TextDecoration =>
  decoration ? (decoration.toUpperCase() as 'UNDERLINE') : 'NONE';

function corners(
  node: RectangleCornerMixin,
  [a, b, c, d]: [number, number, number, number],
) {
  node.topLeftRadius = a;
  node.topRightRadius = b;
  node.bottomRightRadius = c;
  node.bottomLeftRadius = d;
}

function movePath(data: string, x: number, y: number): string {
  let axis = 0;
  return (data.match(/[MLQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [])
    .map((part) =>
      /^[MLQCZ]$/i.test(part)
        ? ((axis = 0), part.toUpperCase())
        : +(Number(part) + (axis++ % 2 ? y : x)).toFixed(5),
    )
    .join(' ');
}

/** Build everything on a page of its own. When a step fails, nothing of it
 * stays in the file. */
export async function buildPackage(
  manifest: FigManifest,
  images: Map<string, Uint8Array>,
  check: () => void,
): Promise<BuildReport> {
  const page = figma.createPage();
  const builder = new Builder(manifest, images, page, check);
  try {
    page.name = manifest.locale
      ? `${manifest.file.name} (${manifest.locale})`
      : manifest.file.name;
    builder.prepareImages();
    await builder.prepareFonts();
    await builder.prepareVariables();
    const frames = await builder.build();
    await builder.remember(frames);
    check();
    await figma.setCurrentPageAsync(page);
    page.selection = frames;
    figma.viewport.scrollAndZoomIntoView(frames);
    return builder.report;
  } catch (error) {
    page.remove();
    for (const item of builder.made.reverse()) item.remove();
    throw error;
  }
}
