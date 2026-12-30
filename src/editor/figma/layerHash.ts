import type {
  AutoLayout,
  CalqoArtboard,
  CalqoLayer,
  ComponentDefinition,
  GroupLayer,
} from '@/lib/schema';
import { childSizing } from '@/editor/layout/autoLayout';
import { canonical, hashAspects, sha256 } from './hash';

/** The hashes of `hash.ts` for Calqo's own layers. They skip what follows from
 * something else: places in a row, text in other languages, animation. */
export function hashLayers(
  layers: CalqoLayer[],
  locale: string,
  parent?: GroupLayer,
  out = new Map<string, string>(),
): Map<string, string> {
  for (const layer of layers) {
    out.set(layer.id, hashLayer(layer, locale, parent));
    if (layer.type === 'group' && !layer.component)
      hashLayers(layer.children, locale, layer, out);
  }
  return out;
}

/** Which of a layer's measures follow from something else. */
export function derived(layer: CalqoLayer, layout: AutoLayout | undefined) {
  const own = layer.type === 'group' ? layer.layout : undefined;
  const item = layer.layoutItem;
  const flows = !!layout && !item?.absolute;
  const covers = (dim: 'w' | 'h') =>
    !!layout &&
    !!item?.absolute &&
    item[dim === 'w' ? 'width' : 'height'] === 'fill';
  const main = layout?.direction === 'vertical' ? 'h' : 'w';
  const follows = (dim: 'w' | 'h') => {
    if (own?.[dim === 'w' ? 'width' : 'height'] === 'hug') return true;
    if (!flows) return covers(dim);
    const sizing = childSizing(layer, layout, dim);
    return (
      sizing !== 'fixed' ||
      (dim !== main &&
        layout.align === 'stretch' &&
        item?.[dim === 'w' ? 'width' : 'height'] !== 'fixed')
    );
  };
  return {
    x: flows || covers('w'),
    y: flows || covers('h'),
    w: follows('w'),
    h: follows('h'),
  };
}

const inLocale = <T>(
  values: Record<string, T> | undefined,
  locale: string,
): T | undefined => values?.[locale];

export function hashLayer(
  layer: CalqoLayer,
  locale: string,
  parent?: GroupLayer,
): string {
  const skip = derived(layer, parent?.layout);
  const { x, y, w, h, rotation, resizeHints, layoutItem } = layer;
  const place = {
    parent: parent?.id,
    x: skip.x ? null : x,
    y: skip.y ? null : y,
    w: skip.w ? null : w,
    h: skip.h ? null : h,
    rotation,
    resizeHints,
    layoutItem,
  };
  const look: Record<string, unknown> = { ...layer };
  const take = (...names: string[]) =>
    names.map((name) => {
      const value = look[name];
      delete look[name];
      return value;
    });
  take('id', 'x', 'y', 'w', 'h', 'rotation', 'resizeHints', 'layoutItem');
  take('animation', 'role', 'resizeLink', 'componentKey', 'overflow');
  let content: unknown = null;
  let order: unknown = null;
  if (layer.type === 'text') {
    take('text', 'runs');
    content = [inLocale(layer.text, locale), inLocale(layer.runs, locale)];
  } else if (layer.type === 'group') {
    take('children', 'component');
    const { component } = layer;
    if (component)
      content = {
        id: component.id,
        main: component.main,
        overrides: Object.fromEntries(
          Object.entries(component.overrides ?? {}).map(([key, value]) => [
            key,
            {
              ...value,
              text: inLocale(value.text, locale),
              runs: inLocale(value.runs, locale),
            },
          ]),
        ),
      };
    else order = layer.children.map((child) => child.id);
  } else if (layer.type === 'image')
    content = take(
      'assetId',
      'fit',
      'crop',
      'focalPoint',
      'rasterEdits',
      'backgroundRemoval',
    );
  else if (layer.type === 'shape' && layer.fill.type === 'image')
    content = take('fill');
  else if (layer.type === 'svg') content = take('assetId');
  else if (layer.type === 'chart') {
    take('data');
    content = 'data' in layer ? layer.data : null;
  } else if (layer.type === 'list') {
    take('items');
    content = 'items' in layer ? layer.items : null;
  }
  return hashAspects({ place, content, look, order });
}

/** The artboard itself: its size, background, and the order of its layers. */
export const hashBoard = (
  board: Pick<
    CalqoArtboard,
    'width' | 'height' | 'background' | 'backgroundVariable' | 'layers'
  >,
): string =>
  hashAspects({
    place: [board.width, board.height],
    content: board.background.type === 'image' ? board.background : null,
    look:
      board.background.type === 'image'
        ? null
        : [board.background, board.backgroundVariable],
    order: board.layers.map((layer) => layer.id),
  });

/** Everything about some layers that shows, without their IDs. */
export function hashContent(
  layers: CalqoLayer[],
  locale: string,
  names: (layer: CalqoLayer) => string = (layer) => layer.id,
  parent?: GroupLayer,
): string {
  const keys = new Map<string, string>();
  const collect = (list: CalqoLayer[]) =>
    list.forEach((layer) => {
      keys.set(layer.id, names(layer));
      if (layer.type === 'group') collect(layer.children);
    });
  collect(layers);
  const visit = (list: CalqoLayer[], above?: GroupLayer): unknown =>
    list.map((layer) => {
      const mask = layer.layerMask;
      const plain = {
        ...layer,
        id: keys.get(layer.id)!,
        ...(mask?.kind === 'clip'
          ? {
              layerMask: {
                ...mask,
                sourceId: keys.get(mask.sourceId) ?? mask.sourceId,
              },
            }
          : {}),
        ...(layer.type === 'group' ? { children: [] } : {}),
      } as CalqoLayer;
      return [
        keys.get(layer.id),
        hashLayer(plain, locale, above && { ...above, id: '' }),
        layer.type === 'group' ? visit(layer.children, layer) : null,
      ];
    });
  return sha256(canonical(visit(layers, parent)));
}

export const hashDefinition = (
  def: ComponentDefinition,
  locale: string,
): string =>
  sha256(
    canonical([
      def.name,
      def.layout?.width === 'hug' ? null : def.w,
      def.layout?.height === 'hug' ? null : def.h,
      def.layout,
      def.variables,
      hashContent(def.children, locale, undefined, {
        layout: def.layout,
      } as GroupLayer),
    ]),
  );
