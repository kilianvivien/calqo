import { produce, type Draft } from 'immer';
import { Text } from 'konva/lib/shapes/Text';
import type {
  AutoLayout,
  CalqoArtboard,
  CalqoLayer,
  GroupLayer,
  LayoutItem,
  TextLayer,
} from '@/lib/schema';
import {
  isRichText,
  layoutRichText,
  runsFor,
  type TextMetricsProvider,
} from '@/editor/typography/richText';

/** Auto-layout groups (1.2).
 *
 * A group with `layout` places its children along one axis with padding, a
 * gap and cross-axis alignment, and can hug its content. Text sized to `hug`
 * follows the copy of the locale being laid out, so a longer translation
 * pushes the next child down instead of overlapping it.
 *
 * Positions depend on the locale. Commands keep stored geometry in step with
 * the active locale (`normalizeEdit`); exporters resolve other locales with
 * {@link artboardForLocale}. Children of a group are group-relative. */

export interface LayoutContext {
  locale: string;
  metrics?: TextMetricsProvider;
}

type Sizing = NonNullable<LayoutItem['width']>;
type Dim = 'w' | 'h';

/** Hug height has a hair of slack so Konva's accumulated line heights never
 * clip the last line of a box sized to fit exactly. */
const HUG_SLACK = 0.5;

export function hasAutoLayout(layers: readonly CalqoLayer[]): boolean {
  return layers.some(
    (layer) => layer.type === 'group' && (Boolean(layer.layout) || hasAutoLayout(layer.children)),
  );
}

function textValue(layer: TextLayer, locale: string): string {
  return layer.text[locale] ?? Object.values(layer.text)[0] ?? '';
}

/** Content size of a text layer at a width (or unwrapped when undefined). */
export function measureTextContent(
  layer: TextLayer,
  ctx: LayoutContext,
  width: number | undefined,
): { w: number; h: number } {
  const value = textValue(layer, ctx.locale);
  const style = layer.style;
  if (!isRichText(layer) && !ctx.metrics) {
    try {
      const node = new Text({
        text: value,
        ...(width !== undefined ? { width } : {}),
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontStyle: style.fontStyle,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        align: style.align,
        wrap: 'word',
      } as ConstructorParameters<typeof Text>[0] & { fontWeight: number | string });
      const h = node.height();
      const w = node.getTextWidth();
      node.destroy();
      if (Number.isFinite(h) && h > 0 && Number.isFinite(w))
        return { w: width ?? Math.ceil(w), h };
    } catch {
      /* no canvas: fall through to the typographic engine */
    }
  }
  const layout = layoutRichText(layer, value, runsFor(layer, ctx.locale), {
    metrics: ctx.metrics,
    width: width ?? 1e6,
    height: null,
  });
  return {
    w: width ?? Math.ceil(layout.contentWidth),
    h: layout.contentHeight,
  };
}

const mainDim = (layout: AutoLayout): Dim => (layout.direction === 'vertical' ? 'h' : 'w');
const crossDim = (layout: AutoLayout): Dim => (layout.direction === 'vertical' ? 'w' : 'h');
const itemKey = (dim: Dim) => (dim === 'w' ? 'width' : 'height');

/** Sizing of a child on one axis, with sensible defaults: text hugs along the
 * flow (and in height inside a row), nested auto-layout groups follow their
 * own setting, others stay. */
export function childSizing(child: CalqoLayer, parent: AutoLayout, dim: Dim): Sizing {
  const explicit = child.layoutItem?.[itemKey(dim)];
  if (explicit) return explicit;
  if (child.type === 'group' && child.layout) return child.layout[itemKey(dim)] === 'hug' ? 'hug' : 'fixed';
  // Text hugs along the flow, and in a row it also hugs its height, so a
  // label sizes its button.
  if (child.type === 'text' && (dim === mainDim(parent) || parent.direction === 'horizontal'))
    return 'hug';
  return 'fixed';
}

/** Size of a child given an assigned size on some axes. Lays out nested
 * auto-layout groups as a side effect. */
function sizeChild(
  child: Draft<CalqoLayer>,
  parent: AutoLayout,
  ctx: LayoutContext,
  assigned: { w?: number; h?: number },
): void {
  if (assigned.w !== undefined) child.w = Math.max(1, assigned.w);
  if (assigned.h !== undefined) child.h = Math.max(1, assigned.h);
  if (child.type === 'group' && child.layout) {
    layoutGroup(child as Draft<GroupLayer>, ctx, assigned);
    return;
  }
  if (child.type !== 'text') return;
  const hugW = assigned.w === undefined && childSizing(child, parent, 'w') === 'hug';
  const hugH = assigned.h === undefined && childSizing(child, parent, 'h') === 'hug';
  if (!hugW && !hugH) return;
  const size = measureTextContent(child as TextLayer, ctx, hugW ? undefined : child.w);
  if (hugW) child.w = Math.max(1, Math.ceil(size.w));
  if (hugH) {
    const height = hugW
      ? measureTextContent(child as TextLayer, ctx, child.w).h
      : size.h;
    child.h = Math.max(1, height + HUG_SLACK);
  }
}

/** Lay out one auto-layout group in place. `assigned` fixes the group's size
 * on an axis when its parent stretches or fills it. */
export function layoutGroup(
  group: Draft<GroupLayer>,
  ctx: LayoutContext,
  assigned: { w?: number; h?: number } = {},
): void {
  const layout = group.layout;
  if (!layout) return;
  const main = mainDim(layout);
  const cross = crossDim(layout);
  const pad = layout.padding;
  const padMain = main === 'h' ? pad.top + pad.bottom : pad.left + pad.right;
  const padCross = cross === 'h' ? pad.top + pad.bottom : pad.left + pad.right;
  const startMain = main === 'h' ? pad.top : pad.left;
  const startCross = cross === 'h' ? pad.top : pad.left;
  const hugMain = assigned[main] === undefined && layout[itemKey(main)] === 'hug';
  const hugCross = assigned[cross] === undefined && layout[itemKey(cross)] === 'hug';
  if (assigned.w !== undefined) group.w = Math.max(1, assigned.w);
  if (assigned.h !== undefined) group.h = Math.max(1, assigned.h);

  const children = group.children as Draft<CalqoLayer>[];
  const flow = children.filter((c) => !c.layoutItem?.absolute && c.visible !== false);
  const stretches = (c: CalqoLayer) => {
    const s = childSizing(c, layout, cross);
    return s === 'fill' || (layout.align === 'stretch' && s !== 'hug' && !(c.layoutItem?.[itemKey(cross)] === 'fixed'));
  };

  // Cross axis: settle children that do not stretch first, so a hugging
  // group knows how wide (or tall) its stretched children must be.
  for (const child of flow) if (!stretches(child)) sizeChild(child, layout, ctx, {});
  let innerCross = group[cross] - padCross;
  if (hugCross) {
    const sized = flow.filter((c) => !stretches(c)).map((c) => c[cross]);
    innerCross = sized.length ? Math.max(...sized) : Math.max(0, innerCross);
  }
  innerCross = Math.max(1, innerCross);
  for (const child of flow) if (stretches(child)) sizeChild(child, layout, ctx, { [cross]: innerCross });

  // Main axis: fill children share what the others leave.
  const fills = flow.filter((c) => childSizing(c, layout, main) === 'fill');
  const gaps = Math.max(0, flow.length - 1) * layout.gap;
  if (fills.length && !hugMain) {
    const used = flow
      .filter((c) => !fills.includes(c))
      .reduce((sum, c) => sum + c[main], 0);
    const each = Math.max(1, (group[main] - padMain - gaps - used) / fills.length);
    for (const child of fills)
      sizeChild(child, layout, ctx, { [main]: each, ...(stretches(child) ? { [cross]: innerCross } : {}) });
  }

  let cursor = startMain;
  for (const child of flow) {
    const pos = main === 'h' ? 'y' : 'x';
    const other = main === 'h' ? 'x' : 'y';
    child[pos] = cursor;
    const free = innerCross - child[cross];
    child[other] =
      startCross +
      (layout.align === 'center' ? free / 2 : layout.align === 'end' ? free : 0);
    cursor += child[main] + layout.gap;
  }
  const content = flow.length ? cursor - layout.gap - startMain : 0;
  if (hugMain) group[main] = Math.max(1, content + padMain);
  if (hugCross) group[cross] = Math.max(1, innerCross + padCross);

  for (const child of children) {
    if (!child.layoutItem?.absolute) continue;
    if (child.layoutItem.width === 'fill') {
      child.x = 0;
      child.w = group.w;
    }
    if (child.layoutItem.height === 'fill') {
      child.y = 0;
      child.h = group.h;
    }
    if (child.type === 'group' && child.layout) layoutGroup(child as Draft<GroupLayer>, ctx, {});
  }
}

/** Lay out every auto-layout group in a layer tree, innermost groups first
 * where they are not driven by a parent. */
export function applyAutoLayoutTree(layers: Draft<CalqoLayer>[], ctx: LayoutContext): void {
  for (const layer of layers) {
    if (layer.type !== 'group') continue;
    if (layer.layout) layoutGroup(layer as Draft<GroupLayer>, ctx);
    else applyAutoLayoutTree(layer.children as Draft<CalqoLayer>[], ctx);
  }
}

/** Order children by where they were dropped along the flow axis. Used when
 * a child of an auto-layout group is dragged: the drop reorders the flow. */
export function reorderByPosition(group: Draft<GroupLayer>): void {
  const layout = group.layout;
  if (!layout) return;
  const main = mainDim(layout);
  const pos = main === 'h' ? 'y' : 'x';
  const slots: number[] = [];
  const flow: Draft<CalqoLayer>[] = [];
  group.children.forEach((child, i) => {
    if (child.layoutItem?.absolute) return;
    slots.push(i);
    flow.push(child as Draft<CalqoLayer>);
  });
  const sorted = [...flow].sort(
    (a, b) => a[pos] + a[main] / 2 - (b[pos] + b[main] / 2),
  );
  if (sorted.every((child, i) => child === flow[i])) return;
  const next = [...group.children];
  slots.forEach((slot, i) => {
    next[slot] = sorted[i] as CalqoLayer;
  });
  group.children = next as typeof group.children;
}

const resolved = new WeakMap<CalqoArtboard, Map<string, CalqoArtboard>>();

/** The artboard as it lays out at a locale. Returns the same object when it
 * has no auto-layout groups. */
export function artboardForLocale(
  artboard: CalqoArtboard,
  locale: string,
  metrics?: TextMetricsProvider,
): CalqoArtboard {
  if (!hasAutoLayout(artboard.layers)) return artboard;
  let byLocale = resolved.get(artboard);
  if (!byLocale) {
    byLocale = new Map();
    resolved.set(artboard, byLocale);
  }
  const cached = metrics ? undefined : byLocale.get(locale);
  if (cached) return cached;
  const next = produce(artboard, (draft) => {
    applyAutoLayoutTree(draft.layers as Draft<CalqoLayer>[], { locale, metrics });
  });
  if (!metrics) byLocale.set(locale, next);
  return next;
}
