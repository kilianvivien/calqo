import { parametricPolygonPoints } from './shapeParams';
import { motionOrigin, stampMotion } from '@/editor/animation/motionOrigin';
import { createId } from '@/lib/utils/ids';
import { ANIM_CAPS, LAYER_DISTANCE, PAINT_NUMBER_RANGE } from '@/lib/schema';
import type {
  ArrowStyle,
  ChartLayer,
  AutoLayout,
  LayoutItem,
  CalqoArtboard,
  CalqoLayer,
  LayerRole,
  LayerSpace,
  Fill,
  GroupLayer,
  ImageLayer,
  ListLayer,
  ListItem,
  ListMarker,
  ShapeLayer,
  StickerOutline,
  SvgLayer,
  TextEffects,
  TextLayer,
} from '@/lib/schema';

export type LayerPatch = Partial<
  Omit<
    CalqoLayer,
    'id' | 'type' | 'children' | 'layerMask' | 'effects' | 'sticker' | 'layoutItem' | 'role' | 'still' | 'space' | 'back'
  >
> & {
  /** `null` goes back to the detected role. */
  role?: LayerRole | null;
  /** Animation themes leave the layer still. */
  still?: boolean;
  /** Its pose in space. `null` lays it flat on the board. */
  space?: LayerSpace | null;
  /** On the back of its group. */
  back?: boolean;
  /** Text-only styled ranges per locale (1.2). `null` clears them all; a
   * locale mapped to an empty list clears that locale. */
  runs?: TextLayer['runs'] | null;
  /** Text-only linked typography style (1.2). `null` detaches. */
  typographyStyleId?: string | null;
  /** Group-only auto-layout (1.2). `null` turns it off. */
  layout?: AutoLayout | null;
  /** Sizing inside an auto-layout parent (1.2). `null` resets it. */
  layoutItem?: LayoutItem | null;
  text?: TextLayer['text'];
  chart?: ChartLayer['chart'];
  data?: ChartLayer['data'];
  format?: ChartLayer['format'];
  colors?: ChartLayer['colors'];
  showValues?: boolean;
  showLabels?: boolean;
  showLegend?: boolean;
  /** Chart-only. `null` goes back to the automatic value. */
  max?: number | null;
  from?: number | null;
  style?: Partial<TextLayer['style']>;
  /** Text-only effects (1.0 B7). `null` clears them. */
  textEffects?: TextEffects | null;
  shape?: ShapeLayer['shape'];
  fill?: Fill;
  stroke?: ShapeLayer['stroke'];
  cornerRadius?: number;
  /** Per-corner radii; `null` clears back to the uniform `cornerRadius`. */
  cornerRadii?: ShapeLayer['cornerRadii'] | null;
  /** Parametric polygon/star spec; `null` makes the polygon plain points. */
  polygon?: ShapeLayer['polygon'] | null;
  pathSegments?: ShapeLayer['pathSegments'];
  fillRule?: ShapeLayer['fillRule'];
  points?: ShapeLayer['points'] | null;
  /** Per-point freehand ribbon widths. `null` clears back to a constant-width
   * stroke. */
  pointWidths?: ShapeLayer['pointWidths'] | null;
  brushStyle?: ShapeLayer['brushStyle'];
  tension?: number;
  arrow?: ArrowStyle;
  fit?: ImageLayer['fit'];
  /** SVG-only tint colour. `null` clears it. */
  color?: SvgLayer['color'] | null;
  /** Image non-destructive edits. `null` clears the field. */
  focalPoint?: ImageLayer['focalPoint'] | null;
  mask?: ImageLayer['mask'] | null;
  filters?: ImageLayer['filters'] | null;
  crop?: ImageLayer['crop'] | null;
  /** Shared layer effects / blend mode. `null` clears effects. */
  layerMask?: CalqoLayer['layerMask'] | null;
  effects?: CalqoLayer['effects'] | null;
  blendMode?: CalqoLayer['blendMode'];
  isolated?: boolean;
  /** Shared sticker outline. `null` clears it. */
  sticker?: StickerOutline | null;
  /** Image-only decorative frame. `null` clears it. */
  frame?: ImageLayer['frame'] | null;
  /** Group-only: bake a Konva transform scale into the group's children. */
  groupScale?: { sx: number; sy: number };
  /** Text and list only: scale the type with its box. */
  textScale?: number;
  /** List-only: replace the full items array. */
  items?: ListItem[];
  /** List-only: replace/patch the marker config. */
  marker?: Partial<ListMarker>;
  /** List-only: horizontal gap between marker and row text. */
  markerGap?: number;
};

export function isGroupLayer(layer: CalqoLayer): layer is GroupLayer {
  return layer.type === 'group';
}

export function flattenLayers(layers: CalqoLayer[]): CalqoLayer[] {
  return layers.flatMap((layer) =>
    isGroupLayer(layer) ? [layer, ...flattenLayers(layer.children)] : [layer],
  );
}

export function findLayer(
  layers: CalqoLayer[],
  id: string,
): CalqoLayer | null {
  for (const layer of layers) {
    if (layer.id === id) return layer;
    if (isGroupLayer(layer)) {
      const child = findLayer(layer.children, id);
      if (child) return child;
    }
  }
  return null;
}

/** The groups around a layer, outermost first. Empty for a top-level layer. */
export function parentGroups(layers: CalqoLayer[], layerId: string): GroupLayer[] {
  for (const layer of layers) {
    if (layer.type !== 'group' || !findLayer(layer.children, layerId)) continue;
    return [layer, ...parentGroups(layer.children, layerId)];
  }
  return [];
}

export function findLayerInArtboard(
  artboard: CalqoArtboard | undefined,
  id: string,
): CalqoLayer | null {
  return artboard ? findLayer(artboard.layers, id) : null;
}

export function updateLayer(
  layers: CalqoLayer[],
  id: string,
  updater: (layer: CalqoLayer) => void,
): boolean {
  for (const layer of layers) {
    if (layer.id === id) {
      updater(layer);
      return true;
    }
    if (isGroupLayer(layer) && updateLayer(layer.children, id, updater)) {
      return true;
    }
  }
  return false;
}

export function removeLayer(
  layers: CalqoLayer[],
  id: string,
): CalqoLayer | null {
  const index = layers.findIndex((layer) => layer.id === id);
  if (index >= 0) {
    return layers.splice(index, 1)[0] ?? null;
  }
  for (const layer of layers) {
    if (isGroupLayer(layer)) {
      const removed = removeLayer(layer.children, id);
      if (removed) return removed;
    }
  }
  return null;
}

export function applyLayerPatch(layer: CalqoLayer, patch: LayerPatch): void {
  if ('resizeHints' in patch) layer.resizeHints = patch.resizeHints;
  if (patch.role !== undefined) {
    if (patch.role === null) delete layer.role;
    else layer.role = patch.role;
  }
  if (patch.still !== undefined) {
    if (patch.still) layer.still = true;
    else delete layer.still;
  }
  if (patch.space !== undefined) {
    if (patch.space === null) delete layer.space;
    else layer.space = patch.space;
  }
  if (patch.back !== undefined) {
    if (patch.back) layer.back = true;
    else delete layer.back;
  }
  if (patch.name !== undefined) layer.name = patch.name;
  if (patch.x !== undefined) layer.x = patch.x;
  if (patch.y !== undefined) layer.y = patch.y;
  if (patch.w !== undefined) layer.w = Math.max(1, patch.w);
  if (patch.h !== undefined) layer.h = Math.max(1, patch.h);
  if (patch.rotation !== undefined) layer.rotation = patch.rotation;
  if (patch.opacity !== undefined) {
    layer.opacity = Math.min(1, Math.max(0, patch.opacity));
  }
  if (patch.visible !== undefined) layer.visible = patch.visible;
  if (patch.locked !== undefined) layer.locked = patch.locked;

  if (patch.layoutItem !== undefined) {
    if (patch.layoutItem === null || !Object.values(patch.layoutItem).some((v) => v !== undefined))
      delete layer.layoutItem;
    else layer.layoutItem = patch.layoutItem;
  }
  if (layer.type === 'text') {
    if (patch.text) layer.text = { ...layer.text, ...patch.text };
    if (patch.runs !== undefined) {
      if (patch.runs === null) delete layer.runs;
      else {
        const runs = { ...layer.runs, ...patch.runs };
        for (const key of Object.keys(runs)) if (!runs[key]?.length) delete runs[key];
        if (Object.keys(runs).length) layer.runs = runs;
        else delete layer.runs;
      }
    }
    if (patch.typographyStyleId !== undefined) {
      if (patch.typographyStyleId === null) delete layer.typographyStyleId;
      else layer.typographyStyleId = patch.typographyStyleId;
    }
    if (patch.style) layer.style = { ...layer.style, ...patch.style };
    if (patch.textEffects !== undefined) {
      const fx = patch.textEffects && pruneTextEffects(patch.textEffects);
      if (fx) layer.textEffects = fx;
      else delete layer.textEffects;
    }
  }
  if (layer.type === 'shape') {
    if (
      patch.shape !== undefined &&
      (patch.shape !== 'path' || patch.pathSegments)
    )
      layer.shape = patch.shape;
    if (layer.shape === 'path') {
      if (patch.pathSegments) layer.pathSegments = patch.pathSegments;
      if (patch.fillRule) layer.fillRule = patch.fillRule;
    } else if (layer.pathSegments) {
      delete layer.pathSegments;
      delete layer.fillRule;
    }
    if (patch.fill) layer.fill = patch.fill;
    if (patch.stroke !== undefined) layer.stroke = patch.stroke;
    if (patch.cornerRadius !== undefined)
      layer.cornerRadius = patch.cornerRadius;
    if (patch.cornerRadii !== undefined) {
      if (patch.cornerRadii === null) delete layer.cornerRadii;
      else layer.cornerRadii = patch.cornerRadii;
    }
    if (patch.polygon !== undefined) {
      if (patch.polygon === null) delete layer.polygon;
      else {
        layer.polygon = patch.polygon;
        // A spec without explicit points (e.g. from MCP) regenerates them.
        if (patch.points === undefined && layer.shape === 'polygon') {
          layer.points = parametricPolygonPoints(
            patch.polygon,
            layer.w,
            Math.max(1, Math.abs(layer.h)),
          );
        }
      }
    }
    if (patch.points !== undefined) {
      if (patch.points === null) delete layer.points;
      else layer.points = patch.points;
    }
    if (patch.pointWidths !== undefined) {
      if (patch.pointWidths === null) delete layer.pointWidths;
      else layer.pointWidths = patch.pointWidths;
    }
    if (patch.brushStyle) layer.brushStyle = patch.brushStyle;
    if (patch.tension !== undefined) layer.tension = patch.tension;
    if (patch.arrow !== undefined) layer.arrow = patch.arrow;
  }
  if (layer.type === 'group' && patch.isolated !== undefined) layer.isolated = patch.isolated;
  if (layer.type === 'group' && patch.layout !== undefined) {
    if (patch.layout === null) delete layer.layout;
    else layer.layout = patch.layout;
  }
  if (patch.blendMode !== undefined) layer.blendMode = patch.blendMode;
  if (patch.layerMask === null) delete layer.layerMask;
  else if (patch.layerMask) layer.layerMask = patch.layerMask;
  if (patch.effects !== undefined) {
    if (patch.effects === null) delete layer.effects;
    else if (layer.type === 'image' || !patch.effects.stack?.some(fx => fx.type === 'duotone')) {
      layer.effects = patch.effects;
    }
  }
  if (patch.sticker !== undefined) {
    if (patch.sticker === null) delete layer.sticker;
    else layer.sticker = patch.sticker;
  }
  if (layer.type === 'image') {
    if (patch.fit) layer.fit = patch.fit;
    if (patch.focalPoint !== undefined) {
      if (patch.focalPoint === null) delete layer.focalPoint;
      else layer.focalPoint = patch.focalPoint;
    }
    if (patch.mask !== undefined) {
      if (patch.mask === null) delete layer.mask;
      else layer.mask = patch.mask;
    }
    if (patch.filters !== undefined) {
      if (patch.filters === null) delete layer.filters;
      else layer.filters = patch.filters;
    }
    if (patch.crop !== undefined) {
      if (patch.crop === null) delete layer.crop;
      else layer.crop = patch.crop;
    }
    if (patch.frame !== undefined) {
      if (patch.frame === null) delete layer.frame;
      else layer.frame = patch.frame;
    }
  }
  // A QR code has two colors of its own. One tint would make it unreadable.
  if (layer.type === 'svg' && !layer.qr && patch.color !== undefined) {
    if (patch.color === null) delete layer.color;
    else layer.color = patch.color;
  }
  if (layer.type === 'list') {
    if (patch.items) layer.items = patch.items;
    if (patch.marker) layer.marker = { ...layer.marker, ...patch.marker };
    if (patch.markerGap !== undefined) layer.markerGap = patch.markerGap;
    if (patch.style) layer.style = { ...layer.style, ...patch.style };
  }
  if (layer.type === 'chart') {
    if (patch.style) layer.style = { ...layer.style, ...patch.style };
    if (patch.chart) layer.chart = patch.chart;
    if (patch.data) layer.data = patch.data;
    if (patch.format) layer.format = patch.format;
    if (patch.colors) layer.colors = patch.colors;
    for (const key of ['showValues', 'showLabels', 'showLegend'] as const)
      if (patch[key] !== undefined) layer[key] = patch[key];
    for (const key of ['max', 'from'] as const) {
      const value = patch[key];
      if (value === null) delete layer[key];
      else if (value !== undefined) layer[key] = value;
    }
  }
  if (patch.textScale !== undefined) scaleTextLayer(layer, patch.textScale);
  if (isGroupLayer(layer) && patch.groupScale) {
    const { sx, sy } = patch.groupScale;
    layer.children.forEach((child) => scaleLayerTree(child, sx, sy));
  }
}

export function layerLabel(layer: CalqoLayer): string {
  if (layer.type === 'shape') return `${layer.shape} shape`;
  return layer.type;
}

export function isListLayer(layer: CalqoLayer): layer is ListLayer {
  return layer.type === 'list';
}

/** Deep-clone a layer (and its group children) under freshly minted ids, so a
 * duplicate/paste never aliases the original's identity. */
export function cloneLayerWithNewIds(layer: CalqoLayer): CalqoLayer {
  return cloneLayersWithNewIds([layer])[0];
}

/** Rebind a clip when both halves are copied together, including in groups. */
export function cloneLayersWithNewIds(layers: CalqoLayer[]): CalqoLayer[] {
  const copies = structuredClone(layers);
  // A copy of a component instance stays linked, but only one instance can be
  // the main; a part copied out of an instance is plain content.
  const reassign = (siblings: CalqoLayer[], inInstance = false) => {
    const ids = new Map(siblings.map(layer => [layer.id, createId('layer')]));
    for (const layer of siblings) {
      layer.id = ids.get(layer.id)!;
      delete layer.resizeLink;
      if (!inInstance) delete layer.componentKey;
      if (isGroupLayer(layer) && layer.component) delete layer.component.main;
      const mask = layer.layerMask;
      if (mask?.kind === 'clip') mask.sourceId = ids.get(mask.sourceId) ?? mask.sourceId;
      if (isGroupLayer(layer)) reassign(layer.children, inInstance || Boolean(layer.component));
      if (layer.type === 'list') layer.items.forEach((item) => (item.id = createId('item')));
    }
  };
  reassign(copies);
  return copies;
}

/** Axis-aligned bounding box of a set of layers in their parent's coordinates.
 * Rotation is ignored for the prototype (uses the unrotated x/y/w/h box). */
export function boundingBox(layers: CalqoLayer[]): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  if (layers.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const layer of layers) {
    minX = Math.min(minX, layer.x);
    minY = Math.min(minY, layer.y);
    maxX = Math.max(maxX, layer.x + layer.w);
    maxY = Math.max(maxY, layer.y + layer.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Scale the type of a text or list, with every size that goes with it. */
function scaleTextLayer(layer: CalqoLayer, k: number): void {
  if (layer.type !== 'text' && layer.type !== 'list' && layer.type !== 'chart')
    return;
  layer.style.fontSize = Math.max(1, layer.style.fontSize * k);
  layer.style.letterSpacing *= k;
  if (layer.type === 'text') {
    if (layer.textEffects) scaleTextEffects(layer.textEffects, k);
    scaleTypography(layer, k);
  } else if (layer.type === 'list') {
    layer.markerGap *= k;
    if (layer.marker.size) layer.marker.size *= k;
  }
}

/** Scale a layer subtree about its parent origin (used when a group node is
 * resized: Konva scales children visually, so we bake that into the schema). */
export function scaleLayerTree(layer: CalqoLayer, sx: number, sy: number): void {
  layer.x *= sx;
  layer.y *= sy;
  layer.w = Math.max(1, layer.w * sx);
  layer.h = Math.max(1, layer.h * sy);
  scaleTextLayer(layer, Math.sqrt(sx * sy));
  if (layer.type === 'shape' && layer.points) {
    layer.points = layer.points.map((value, i) => value * (i % 2 === 0 ? sx : sy));
  }
  if (isGroupLayer(layer)) {
    scaleAutoLayout(layer, sx, sy);
    layer.children.forEach((child) => {
      scaleLayerTree(child, sx, sy);
      scaleMotion(child, sx, sy);
    });
  }
}

/** Scale how far a part of a group travels, so a smaller copy of the group moves
 * in proportion. */
export function scaleMotion(layer: CalqoLayer, sx: number, sy: number): void {
  const animation = layer.animation;
  if (!animation) return;
  const origin = motionOrigin(animation);
  const scale = Math.sqrt(sx * sy);
  const within = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));
  if (animation.mode === 'custom') {
    for (const window of animation.windows)
      for (const { prop, keyframes } of window.tracks) {
        if (prop === 'depth')
          for (const k of keyframes)
            k.value = within(k.value * scale, -ANIM_CAPS.depth, ANIM_CAPS.depth);
        if (prop !== 'dx' && prop !== 'dy') continue;
        for (const k of keyframes)
          k.value = within(
            k.value * (prop === 'dx' ? sx : sy),
            -ANIM_CAPS.offset,
            ANIM_CAPS.offset,
          );
      }
  } else {
    for (const slot of [animation.enter, animation.emphasis, animation.exit])
      if (slot?.distance !== undefined)
        slot.distance = within(slot.distance * scale, 0.01, ANIM_CAPS.distance);
  }
  if (animation.distance)
    animation.distance = within(
      animation.distance * scale,
      LAYER_DISTANCE.min,
      LAYER_DISTANCE.max,
    );
  for (const track of animation.paint ?? []) {
    if (track.prop !== 'letter-spacing' && track.prop !== 'depth') continue;
    const { min, max } = PAINT_NUMBER_RANGE[track.prop];
    for (const k of track.keyframes) k.value = within(k.value * scale, min, max);
  }
  // Another size is not an edit by hand.
  if (origin && animation.mode === 'preset')
    layer.animation = stampMotion(animation, origin);
}

/** Move an item within an array from one index to another, returning a new
 * array (top-level layer reordering for the layers panel). */
export function moveInArray<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length) return items;
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Drop empty parts so a cleared effect leaves no `textEffects` behind. */
export function pruneTextEffects(fx: TextEffects): TextEffects | null {
  const next: TextEffects = {};
  if (fx.extrusion) next.extrusion = fx.extrusion;
  if (fx.fill) next.fill = fx.fill;
  if (fx.outlines?.length) next.outlines = fx.outlines;
  if (fx.highlight) next.highlight = fx.highlight;
  if (fx.shape) next.shape = fx.shape;
  return Object.keys(next).length ? next : null;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Scale pixel sizes inside text effects with the text, within schema bounds.
 * Path baselines are normalised to the box and warps are unitless. */
export function scaleTextEffects(fx: TextEffects, scale: number): void {
  if (fx.extrusion)
    fx.extrusion = { ...fx.extrusion, depth: clamp(Math.round(fx.extrusion.depth * scale), 1, 48) };
  if (fx.outlines)
    fx.outlines = fx.outlines.map((o) => ({ ...o, width: clamp(o.width * scale, 0.5, 100) }));
  if (fx.highlight)
    fx.highlight = {
      ...fx.highlight,
      padding: clamp(fx.highlight.padding * scale, 0, 200),
      radius: clamp(fx.highlight.radius * scale, 0, 200),
    };
  if (fx.shape && (fx.shape.kind === 'arc' || fx.shape.kind === 'circle'))
    fx.shape = { ...fx.shape, radius: clamp(fx.shape.radius * scale, 8, 20_000) };
}

/** Scale the 1.2 spacing on a text layer: paragraph spacing and range
 * tracking (kerning is in ems and scales with the font). */
export function scaleTypography(layer: TextLayer, scale: number): void {
  if (layer.style.paragraphSpacing)
    layer.style.paragraphSpacing = clamp(layer.style.paragraphSpacing * scale, 0, 2000);
  for (const runs of Object.values(layer.runs ?? {}))
    for (const run of runs)
      if (run.letterSpacing !== undefined)
        run.letterSpacing = clamp(run.letterSpacing * scale, -100, 400);
}

/** Scale an auto-layout group's gap and padding. */
export function scaleAutoLayout(group: GroupLayer, sx: number, sy = sx): void {
  const layout = group.layout;
  if (!layout) return;
  const len = (n: number, k: number) => clamp(n * k, 0, 10_000);
  layout.gap = len(layout.gap, layout.direction === 'vertical' ? sy : sx);
  layout.padding = {
    top: len(layout.padding.top, sy),
    right: len(layout.padding.right, sx),
    bottom: len(layout.padding.bottom, sy),
    left: len(layout.padding.left, sx),
  };
}

/** Why a clip mask would have no effect, or null when it works. The renderer
 * resolves the source among siblings and never follows a chain. */
export function clipMaskProblem(
  layer: CalqoLayer,
  siblings: readonly CalqoLayer[],
): string | null {
  const mask = layer.layerMask;
  if (mask?.kind !== 'clip') return null;
  if (mask.sourceId === layer.id) return 'a layer cannot clip itself';
  const source = siblings.find((item) => item.id === mask.sourceId);
  if (!source)
    return `clip source "${mask.sourceId}" is not a sibling of this layer`;
  if (source.layerMask?.kind === 'clip') return 'clip masks cannot be chained';
  return null;
}

/** Visit every layer together with the list it belongs to. */
export function walkSiblings(
  layers: CalqoLayer[],
  visit: (layer: CalqoLayer, siblings: CalqoLayer[]) => void,
): void {
  for (const layer of layers) {
    visit(layer, layers);
    if (isGroupLayer(layer)) walkSiblings(layer.children, visit);
  }
}
