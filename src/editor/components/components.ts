import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ComponentDefinition,
  ComponentOverride,
  GroupLayer,
  TextLayer,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { flattenLayers, scaleAutoLayout, scaleLayerTree } from '@/editor/utils/layers';
import { carryRuns } from '@/editor/typography/textRuns';

/** Components (1.2).
 *
 * A component is a reusable group stored on the project. Each instance is a
 * group with a `component` link whose children are generated from the
 * component: the parts keep their component id in `componentKey`, so the
 * generated layers can be matched across updates.
 *
 * Instances may change text (and its emphasis), images, colours and
 * visibility. Those edits are recorded as overrides; every other edit to a
 * part is undone by the next sync, which is how the component protects its
 * structure. Parts listed in `fixed` take no overrides at all. One instance
 * can be the main: editing it edits the component, and every other instance
 * follows. */

export type ComponentInstanceLayer = GroupLayer & {
  component: NonNullable<GroupLayer['component']>;
};

export function isInstance(layer: CalqoLayer): layer is ComponentInstanceLayer {
  return layer.type === 'group' && Boolean(layer.component);
}

export function findComponent(
  project: Pick<CalqoProject, 'components'>,
  id: string,
): ComponentDefinition | undefined {
  return project.components?.find((def) => def.id === id);
}

/** Every instance in a layer tree. Instances never nest. */
export function collectInstances(layers: readonly CalqoLayer[]): ComponentInstanceLayer[] {
  const out: ComponentInstanceLayer[] = [];
  const visit = (list: readonly CalqoLayer[]) => {
    for (const layer of list) {
      if (isInstance(layer)) out.push(layer);
      else if (layer.type === 'group') visit(layer.children);
    }
  };
  visit(layers);
  return out;
}

export interface InstanceRef {
  artboardId: string;
  artboardName: string;
  layer: ComponentInstanceLayer;
}

export function instancesOf(project: CalqoProject, componentId: string): InstanceRef[] {
  return project.artboards.flatMap((board) =>
    collectInstances(board.layers)
      .filter((layer) => layer.component.id === componentId)
      .map((layer) => ({ artboardId: board.id, artboardName: board.name, layer })),
  );
}

/** The instance that contains a layer, if any. */
export function owningInstance(
  layers: readonly CalqoLayer[],
  layerId: string,
): ComponentInstanceLayer | undefined {
  for (const instance of collectInstances(layers)) {
    if (instance.id === layerId) return instance;
    if (flattenLayers(instance.children).some((child) => child.id === layerId)) return instance;
  }
  return undefined;
}

/** Remove component links from a subtree, in place. */
export function stripComponentLinks(layer: CalqoLayer): void {
  delete layer.componentKey;
  if (layer.type === 'group') {
    delete layer.component;
    layer.children.forEach(stripComponentLinks);
  }
}

/** A detached copy of an instance: a plain group with the same content. */
export function detachedCopy(layer: CalqoLayer): CalqoLayer {
  const copy = structuredClone(layer);
  stripComponentLinks(copy);
  return copy;
}

/** Component parts, keyed by part id. */
function partsOf(children: readonly CalqoLayer[], key: (layer: CalqoLayer) => string | undefined) {
  const out = new Map<string, CalqoLayer>();
  for (const layer of flattenLayers(children as CalqoLayer[])) {
    const id = key(layer);
    if (id && !out.has(id)) out.set(id, layer);
  }
  return out;
}

/** Turn a group's content into a component definition. Part ids stay the
 * layer ids, so the group itself can become the main instance. */
export function definitionFromGroup(group: GroupLayer, id: string, name: string): ComponentDefinition {
  const children = structuredClone(group.children);
  const clean = (layer: CalqoLayer) => {
    stripComponentLinks(layer);
    delete layer.resizeLink;
    if (layer.type === 'group') layer.children.forEach(clean);
  };
  children.forEach(clean);
  const def: ComponentDefinition = {
    id,
    name: name.trim().slice(0, 64) || group.name,
    w: Math.max(1, group.w),
    h: Math.max(1, group.h),
    children,
  };
  if (group.layout) def.layout = structuredClone(group.layout);
  if (group.variables?.gap || group.variables?.padding)
    def.variables = { gap: group.variables.gap, padding: group.variables.padding };
  return def;
}

interface Scale {
  x: number;
  y: number;
}

const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
const unit = (scale: Scale) => same(scale.x, 1) && same(scale.y, 1);

/** The instance's scale, including a resize since the last sync. */
export function instanceScale(layer: ComponentInstanceLayer): Scale {
  const scale = layer.component.scale ?? { x: 1, y: 1 };
  const size = layer.component.size;
  if (!size) return scale;
  return {
    x: scale.x * (same(layer.w, size.w) || size.w <= 0 ? 1 : layer.w / size.w),
    y: scale.y * (same(layer.h, size.h) || size.h <= 0 ? 1 : layer.h / size.h),
  };
}

/** Component content rebuilt from the main instance, at component scale. */
export function definitionFromMain(
  def: ComponentDefinition,
  main: ComponentInstanceLayer,
  scale: Scale = instanceScale(main),
): ComponentDefinition {
  const children = structuredClone(main.children);
  const seen = new Set<string>();
  const rekey = (layer: CalqoLayer) => {
    let key = layer.componentKey ?? layer.id;
    if (seen.has(key)) key = createId('part');
    seen.add(key);
    layer.id = key;
    delete layer.componentKey;
    delete layer.resizeLink;
    if (layer.type === 'group') {
      delete layer.component;
      layer.children.forEach(rekey);
    }
  };
  children.forEach(rekey);
  // Clip masks point at sibling ids, which are now part keys.
  const keys = new Map(
    flattenLayers(main.children).map((layer) => [layer.id, layer.componentKey ?? layer.id]),
  );
  for (const layer of flattenLayers(children)) {
    if (layer.layerMask?.kind === 'clip')
      layer.layerMask.sourceId = keys.get(layer.layerMask.sourceId) ?? layer.layerMask.sourceId;
  }
  const next: ComponentDefinition = {
    ...def,
    w: Math.max(1, main.w / scale.x),
    h: Math.max(1, main.h / scale.y),
    children,
  };
  if (main.layout) {
    const holder = { layout: structuredClone(main.layout) } as GroupLayer;
    if (!unit(scale)) scaleAutoLayout(holder, 1 / scale.x, 1 / scale.y);
    next.layout = holder.layout;
  } else delete next.layout;
  if (!unit(scale)) next.children.forEach((child) => scaleLayerTree(child, 1 / scale.x, 1 / scale.y));
  if (main.variables?.gap || main.variables?.padding)
    next.variables = { gap: main.variables.gap, padding: main.variables.padding };
  else delete next.variables;
  return next;
}

// --- Overrides -------------------------------------------------------------

const json = (value: unknown) => JSON.stringify(value ?? null);

function textColor(layer: CalqoLayer): string | undefined {
  if (layer.type === 'text' || layer.type === 'list') return layer.style.color;
  if (layer.type === 'svg') return layer.color;
  return undefined;
}

function solidFill(layer: CalqoLayer): string | undefined {
  return layer.type === 'shape' && layer.fill.type === 'solid' ? layer.fill.color : undefined;
}

function imageOf(layer: CalqoLayer): ComponentOverride['image'] | undefined {
  if (layer.type === 'image')
    return {
      assetId: layer.assetId,
      ...(layer.crop ? { crop: layer.crop } : {}),
      ...(layer.focalPoint ? { focalPoint: layer.focalPoint } : {}),
    };
  if (layer.type === 'svg') return { assetId: layer.assetId };
  return undefined;
}

function prune(ov: ComponentOverride): ComponentOverride | undefined {
  if (ov.text && !Object.keys(ov.text).length) delete ov.text;
  if (ov.runs && !Object.keys(ov.runs).length) delete ov.runs;
  return Object.keys(ov).length ? ov : undefined;
}

/** Fold the edit of one part (`was` → `now`) into its override. Only what
 * changed in this edit moves; values back at the component's drop out. */
export function partOverride(
  part: CalqoLayer,
  was: CalqoLayer,
  now: CalqoLayer,
  current: ComponentOverride | undefined,
): ComponentOverride | undefined {
  const ov: ComponentOverride = structuredClone(current ?? {});
  if (now.visible !== was.visible) {
    if (now.visible === part.visible) delete ov.visible;
    else ov.visible = now.visible;
  }
  if (now.type === 'text' && was.type === 'text' && part.type === 'text') {
    if (now.text !== was.text) {
      for (const locale of new Set([...Object.keys(now.text), ...Object.keys(was.text)])) {
        const value = now.text[locale];
        if (value === was.text[locale] || value === undefined) continue;
        ov.text ??= {};
        if (value === part.text[locale]) delete ov.text[locale];
        else ov.text[locale] = value;
      }
    }
    if (json(now.runs) !== json(was.runs)) {
      for (const locale of new Set([
        ...Object.keys(now.runs ?? {}),
        ...Object.keys(was.runs ?? {}),
      ])) {
        const runs = now.runs?.[locale] ?? [];
        if (json(runs) === json(was.runs?.[locale] ?? [])) continue;
        ov.runs ??= {};
        if (json(runs) === json(part.runs?.[locale] ?? []) && !ov.text?.[locale])
          delete ov.runs[locale];
        else ov.runs[locale] = runs;
      }
    }
  }
  const color = textColor(now);
  if (color !== textColor(was)) {
    if (color === undefined || color === textColor(part)) delete ov.color;
    else ov.color = color;
  }
  const fill = solidFill(now);
  if (fill !== solidFill(was)) {
    if (fill === undefined || fill === solidFill(part)) delete ov.fill;
    else ov.fill = fill;
  }
  const image = imageOf(now);
  if (image && json(image) !== json(imageOf(was))) {
    if (json(image) === json(imageOf(part))) delete ov.image;
    else ov.image = image;
  }
  return prune(ov);
}

/** Record the overrides an edit made to an instance. */
export function captureOverrides(
  def: ComponentDefinition,
  was: GroupLayer,
  now: GroupLayer,
): Record<string, ComponentOverride> | undefined {
  const overrides = structuredClone(now.component?.overrides ?? {});
  const fixed = new Set(def.fixed ?? []);
  const parts = partsOf(def.children, (layer) => layer.id);
  const before = partsOf(was.children, (layer) => layer.componentKey);
  for (const [key, layer] of partsOf(now.children, (l) => l.componentKey)) {
    const old = before.get(key);
    const part = parts.get(key);
    if (!old || !part || old === layer || fixed.has(key)) continue;
    const next = partOverride(part, old, layer, overrides[key]);
    if (next) overrides[key] = next;
    else delete overrides[key];
  }
  return Object.keys(overrides).length ? overrides : undefined;
}

function applyOverride(layer: CalqoLayer, ov: ComponentOverride): void {
  if (ov.visible !== undefined) layer.visible = ov.visible;
  if (layer.type === 'text') {
    for (const [locale, value] of Object.entries(ov.text ?? {})) {
      const runs = layer.runs?.[locale];
      if (runs?.length && !ov.runs?.[locale]) {
        const carried = carryRuns(layer.text[locale] ?? '', runs, value);
        if (carried.length) layer.runs![locale] = carried;
        else delete layer.runs![locale];
      }
      layer.text[locale] = value;
      delete layer.overflow;
    }
    for (const [locale, runs] of Object.entries(ov.runs ?? {})) {
      layer.runs ??= {};
      if (runs.length) layer.runs[locale] = runs;
      else delete layer.runs[locale];
    }
    if (layer.runs && !Object.keys(layer.runs).length) delete layer.runs;
  }
  if (ov.color !== undefined) {
    if (layer.type === 'text' || layer.type === 'list') {
      layer.style.color = ov.color;
      if (layer.variables) delete layer.variables.text;
    } else if (layer.type === 'svg') {
      layer.color = ov.color;
      if (layer.variables) delete layer.variables.fill;
    }
  }
  if (ov.fill !== undefined && layer.type === 'shape') {
    layer.fill = { type: 'solid', color: ov.fill };
    if (layer.variables) delete layer.variables.fill;
  }
  if (ov.image) {
    if (layer.type === 'image') {
      if (layer.assetId !== ov.image.assetId) {
        delete layer.rasterEdits;
        delete layer.backgroundRemoval;
      }
      layer.assetId = ov.image.assetId;
      if (ov.image.crop) layer.crop = ov.image.crop;
      else delete layer.crop;
      if (ov.image.focalPoint) layer.focalPoint = ov.image.focalPoint;
      else delete layer.focalPoint;
    } else if (layer.type === 'svg') layer.assetId = ov.image.assetId;
  }
  if (layer.variables && !Object.values(layer.variables).some(Boolean)) delete layer.variables;
}

// --- Sync ------------------------------------------------------------------

/** Rebuild an instance from its component, keeping its position, scale,
 * overrides and the ids of the parts it already had. */
export function syncInstance(
  instance: ComponentInstanceLayer,
  def: ComponentDefinition,
  overrides: Record<string, ComponentOverride> | undefined = instance.component.overrides,
  scale: Scale = instanceScale(instance),
): ComponentInstanceLayer {
  const ids = new Map<string, string>();
  for (const layer of flattenLayers(instance.children))
    if (layer.componentKey && !ids.has(layer.componentKey)) ids.set(layer.componentKey, layer.id);
  const children = structuredClone(def.children);
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  const assign = (layer: CalqoLayer) => {
    const key = layer.id;
    let id = ids.get(key);
    if (!id || used.has(id)) id = createId('layer');
    used.add(id);
    assigned.set(key, id);
    layer.componentKey = key;
    layer.id = id;
    if (layer.type === 'group') layer.children.forEach(assign);
  };
  children.forEach(assign);
  const fixed = new Set(def.fixed ?? []);
  for (const layer of flattenLayers(children)) {
    if (layer.layerMask?.kind === 'clip')
      layer.layerMask.sourceId = assigned.get(layer.layerMask.sourceId) ?? layer.layerMask.sourceId;
    const ov = overrides?.[layer.componentKey!];
    if (ov && !fixed.has(layer.componentKey!)) applyOverride(layer, ov);
  }
  if (!unit(scale)) children.forEach((child) => scaleLayerTree(child, scale.x, scale.y));

  const next: ComponentInstanceLayer = {
    ...instance,
    w: def.w * scale.x,
    h: def.h * scale.y,
    children,
    component: { ...instance.component },
  };
  if (def.layout) {
    next.layout = structuredClone(def.layout);
    if (!unit(scale)) scaleAutoLayout(next, scale.x, scale.y);
  } else delete next.layout;
  if (def.variables) next.variables = { ...def.variables };
  else delete next.variables;
  if (unit(scale)) delete next.component.scale;
  else next.component.scale = scale;
  const kept = overrides && Object.fromEntries(
    Object.entries(overrides).filter(([key]) => !fixed.has(key)),
  );
  if (kept && Object.keys(kept).length) next.component.overrides = kept;
  else delete next.component.overrides;
  next.component.size = { w: next.w, h: next.h };
  return next;
}

/** A new instance of a component, at component scale. */
export function createInstance(
  def: ComponentDefinition,
  at: { x: number; y: number },
  options: { main?: boolean; name?: string } = {},
): ComponentInstanceLayer {
  const shell: ComponentInstanceLayer = {
    id: createId('layer'),
    name: options.name ?? def.name,
    type: 'group',
    x: at.x,
    y: at.y,
    w: def.w,
    h: def.h,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    children: [],
    component: { id: def.id, ...(options.main ? { main: true } : {}) },
  };
  return syncInstance(shell, def, undefined, { x: 1, y: 1 });
}

/** Overrides an instance carries, by part name, for the inspector. */
export function overrideSummary(
  def: ComponentDefinition,
  instance: ComponentInstanceLayer,
): { key: string; name: string; kinds: (keyof ComponentOverride)[] }[] {
  const parts = partsOf(def.children, (layer) => layer.id);
  return Object.entries(instance.component.overrides ?? {}).map(([key, ov]) => ({
    key,
    name: parts.get(key)?.name ?? key,
    kinds: Object.keys(ov) as (keyof ComponentOverride)[],
  }));
}

// --- Edit normalization --------------------------------------------------

function mapLayers(
  layers: CalqoLayer[],
  visit: (layer: ComponentInstanceLayer) => CalqoLayer,
): CalqoLayer[] {
  let changed = false;
  const out = layers.map((layer) => {
    let next: CalqoLayer = layer;
    if (isInstance(layer)) next = visit(layer);
    else if (layer.type === 'group') {
      const children = mapLayers(layer.children, visit);
      if (children !== layer.children) next = { ...layer, children };
    }
    if (next !== layer) changed = true;
    return next;
  });
  return changed ? out : layers;
}

/** Keep components and instances consistent after an edit: the main's
 * edits update its component, instance edits become overrides, and every
 * affected instance is rebuilt. Returns null when nothing changes. */
export function normalizeComponents(
  before: CalqoProject | undefined,
  after: CalqoProject,
): { components?: ComponentDefinition[]; artboards: CalqoArtboard[] } | null {
  const defsBefore = new Map(before?.components?.map((def) => [def.id, def]));
  const boardsBefore = new Map(before?.artboards.map((board) => [board.id, board]));
  const anyInstance = after.artboards.some((board) => collectInstances(board.layers).length);
  if (!after.components?.length && !defsBefore.size && !anyInstance) return null;

  const oldLayerMaps = new Map<string, Map<string, CalqoLayer>>();
  const oldLayers = (boardId: string) => {
    let map = oldLayerMaps.get(boardId);
    if (!map) {
      const board = boardsBefore.get(boardId);
      map = new Map(board ? flattenLayers(board.layers).map((l) => [l.id, l]) : []);
      oldLayerMaps.set(boardId, map);
    }
    return map;
  };

  // One main per component: the one that already was, otherwise the first.
  const defs = new Map(after.components?.map((def) => [def.id, def]));
  const mains = new Map<string, { boardId: string; layer: ComponentInstanceLayer }[]>();
  for (const board of after.artboards)
    for (const layer of collectInstances(board.layers))
      if (layer.component.main) {
        const list = mains.get(layer.component.id) ?? [];
        list.push({ boardId: board.id, layer });
        mains.set(layer.component.id, list);
      }
  const demoted = new Set<string>();
  const sources = new Set<string>();
  for (const [id, list] of mains) {
    const keep =
      list.find(({ boardId, layer }) => {
        const old = oldLayers(boardId).get(layer.id);
        return old && isInstance(old) && old.component.main;
      }) ?? list[0];
    for (const entry of list) if (entry !== keep) demoted.add(entry.layer.id);
    const def = defs.get(id);
    if (!def) continue;
    const old = oldLayers(keep.boardId).get(keep.layer.id);
    if (!old || old === keep.layer || !isInstance(old) || !old.component.main) continue;
    // A resize only rescales the main; any other edit edits the component.
    const scale = instanceScale(keep.layer);
    const stored = keep.layer.component.scale ?? { x: 1, y: 1 };
    if (!same(scale.x, stored.x) || !same(scale.y, stored.y)) continue;
    if (old.children === keep.layer.children && json(old.layout) === json(keep.layer.layout)) continue;
    defs.set(id, definitionFromMain(def, keep.layer, scale));
    sources.add(keep.layer.id);
  }

  const changedDefs = new Set(
    [...defs].filter(([id, def]) => defsBefore.get(id) !== def).map(([id]) => id),
  );
  for (const id of defsBefore.keys()) if (!defs.has(id)) changedDefs.add(id);
  let boardsChanged = false;
  const artboards = after.artboards.map((board) => {
    const old = boardsBefore.get(board.id);
    if (old === board && !changedDefs.size && !demoted.size) return board;
    const previous = oldLayers(board.id);
    const layers = mapLayers(board.layers, (layer) => {
      const def = defs.get(layer.component.id);
      if (!def) return detachedCopy(layer);
      const was = previous.get(layer.id);
      const isDemoted = demoted.has(layer.id);
      if (was === layer && !changedDefs.has(def.id) && !isDemoted) return layer;
      const scale = instanceScale(layer);
      let current: ComponentInstanceLayer = layer;
      if (isDemoted) {
        current = { ...layer, component: { ...layer.component } };
        delete current.component.main;
      }
      if (sources.has(layer.id)) {
        // The main already shows the new content; record its scale and size.
        return {
          ...current,
          component: { ...current.component, size: { w: layer.w, h: layer.h } },
        };
      }
      let overrides = current.component.overrides;
      if (!current.component.main && was && isInstance(was) && was.component.id === def.id && was !== layer)
        overrides = captureOverrides(def, was, current);
      if (current.component.main) overrides = undefined;
      return syncInstance(current, def, overrides, scale);
    });
    if (layers === board.layers) return board;
    boardsChanged = true;
    return { ...board, layers };
  });
  const components =
    after.components && [...defs.values()].some((def, i) => def !== after.components![i])
      ? after.components.map((def) => defs.get(def.id) ?? def)
      : undefined;
  if (!boardsChanged && !components) return null;
  return { components, artboards };
}

/** After layout has run, remember each instance's size so the next edit can
 * tell a resize from a reflow. Mutates drafts. */
export function recordInstanceSizes(layers: CalqoLayer[]): void {
  for (const instance of collectInstances(layers)) {
    const size = instance.component.size;
    if (!size || !same(size.w, instance.w) || !same(size.h, instance.h))
      instance.component.size = { w: instance.w, h: instance.h };
  }
}

/** Parts of a component that are text layers, for the inspector. */
export function textParts(def: ComponentDefinition): TextLayer[] {
  return flattenLayers(def.children).filter((layer): layer is TextLayer => layer.type === 'text');
}
