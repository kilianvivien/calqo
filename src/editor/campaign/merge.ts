import type {
  BoardCampaign,
  CalqoArtboard,
  CalqoLayer,
  CampaignAspect,
  GroupLayer,
} from '@/lib/schema';
import { CAMPAIGN_ASPECTS } from '@/lib/schema';
import { fitLayers } from '@/editor/resize/magicResize';
import { flattenLayers } from '@/editor/utils/layers';
import {
  carry,
  changedWords,
  differing,
  measure,
  measureBoard,
  type Made,
} from './aspects';

/** Bringing an existing post up to date without losing what was changed on it
 * by hand (1.3). */

/** Stands for the artboard itself where a layer id is expected. */
export const BOARD = '';

/** A part that keeps the value set by hand. */
export interface Kept {
  layerId: string;
  layer: string;
  aspect: CampaignAspect;
  /** The campaign now has another value for it than when it was changed. */
  conflict: boolean;
  /** Locked parts cannot be replaced by a refresh. */
  locked: boolean;
}

export interface Change {
  layerId: string;
  layer: string;
  aspect: CampaignAspect | 'added' | 'removed';
  /** Words before and after, by language. */
  words?: { locale: string; before: string; after: string }[];
}

export interface Merged {
  board: CalqoArtboard;
  kept: Kept[];
  changes: Change[];
}

export const choiceKey = (board: string, layer: string, aspect: string) =>
  `${board}:${layer}:${aspect}`;

interface Place {
  layer: CalqoLayer;
  parent?: GroupLayer;
}
function places(
  layers: CalqoLayer[],
  out = new Map<string, Place>(),
  parent?: GroupLayer,
): Map<string, Place> {
  for (const layer of layers) {
    out.set(layer.id, { layer, parent });
    if (layer.type === 'group') places(layer.children, out, layer);
  }
  return out;
}

/** Parts of a post that no longer are as the campaign made them. */
export function editedParts(
  board: CalqoArtboard,
): { layerId: string; layer: string; aspect: CampaignAspect }[] {
  const made = board.campaign;
  if (!made) return [];
  const out: { layerId: string; layer: string; aspect: CampaignAspect }[] = [];
  const look = measureBoard(board);
  if (look.look !== made.look || look.assetId !== made.assetId)
    out.push({ layerId: BOARD, layer: board.name, aspect: 'style' });
  for (const { layer, parent } of places(board.layers).values()) {
    const entry = made.layers[layer.id];
    if (entry)
      for (const aspect of differing(entry, measure(layer, parent)))
        out.push({ layerId: layer.id, layer: layer.name, aspect });
  }
  return out;
}

/** Whether layers were added, moved or taken out of their group. Then the post
 * keeps its own order of layers. */
function rearranged(board: CalqoArtboard, made: BoardCampaign): boolean {
  const now = flattenLayers(board.layers).map(({ id }) => id);
  if (now.some((id) => !made.layers[id])) return true;
  const here = new Set(now);
  const was = Object.keys(made.layers).filter((id) => here.has(id));
  return was.some((id, i) => id !== now[i]);
}

export function mergePost(
  current: CalqoArtboard,
  fresh: CalqoArtboard,
  locales: string[],
  /** `choiceKey`s of parts that take the campaign's value after all. */
  replace: ReadonlySet<string> = new Set(),
): Merged {
  const made = current.campaign!;
  const next = fresh.campaign!;
  const here = places(current.layers);
  const there = places(fresh.layers);
  /** Template layer → this post's layer, also when it was deleted here. */
  const known = new Map(
    Object.entries(made.layers).map(([id, entry]) => [entry.from, id]),
  );
  /** Layer id of the fresh post → id it has in this one. */
  const ids = new Map(
    Object.entries(next.layers).map(([id, { from }]) => [
      id,
      known.get(from) ?? id,
    ]),
  );
  const byFrom = new Map(
    Object.entries(next.layers).map(([id, { from }]) => [from, id]),
  );
  const kept: Kept[] = [];
  const refit = new Set<string>();

  /** One layer of the campaign with the parts that stay as they are here. */
  const update = (
    freshId: string,
    children: CalqoLayer[] | null,
  ): CalqoLayer => {
    const id = ids.get(freshId)!;
    const layer = { ...there.get(freshId)!.layer, id } as CalqoLayer;
    if (layer.type === 'group') layer.children = children ?? [];
    const old = here.get(id);
    const entry = made.layers[id];
    if (!old || !entry) return layer;
    const edited = differing(entry, measure(old.layer, old.parent));
    const locks = made.locks?.[id] ?? [];
    for (const aspect of CAMPAIGN_ASPECTS) {
      const locked = locks.includes(aspect);
      if (!locked && !edited.includes(aspect)) continue;
      if (!locked && replace.has(choiceKey(current.id, id, aspect))) continue;
      // A lock on words also holds the ones the campaign wrote.
      carry(layer, old.layer, aspect, locked ? undefined : entry);
      kept.push({
        layerId: id,
        layer: old.layer.name,
        aspect,
        conflict: differing(entry, next.layers[freshId]).includes(aspect),
        locked,
      });
      if (aspect === 'content' && layer.type === 'text') refit.add(id);
      if (aspect === 'style') refit.delete(id);
    }
    return layer;
  };

  let layers: CalqoLayer[];
  if (!rearranged(current, made)) {
    const visit = (list: CalqoLayer[]): CalqoLayer[] =>
      list.flatMap((layer) => {
        const id = ids.get(layer.id)!;
        // Deleted here, so it stays deleted.
        if (made.layers[id] && !here.has(id)) return [];
        return [
          update(
            layer.id,
            layer.type === 'group' ? visit(layer.children) : null,
          ),
        ];
      });
    layers = visit(fresh.layers);
  } else {
    const visit = (list: CalqoLayer[], parent?: GroupLayer): CalqoLayer[] =>
      list.flatMap((layer): CalqoLayer[] => {
        const children =
          layer.type === 'group' ? visit(layer.children, layer) : null;
        const own =
          layer.type === 'group' ? { ...layer, children: children! } : layer;
        const entry = made.layers[layer.id];
        if (!entry) return [own];
        const freshId = byFrom.get(entry.from);
        if (freshId) return [update(freshId, children)];
        // Gone from the template. It stays only if someone worked on it.
        const used =
          made.locks?.[layer.id]?.length ||
          differing(entry, measure(layer, parent)).length ||
          children?.length;
        return used ? [own] : [];
      });
    layers = visit(current.layers);
    // New in the template: put each after the layer it follows there.
    const add = (list: CalqoLayer[], group: CalqoLayer | null) => {
      list.forEach((layer, i) => {
        const id = ids.get(layer.id)!;
        const isNew = !known.has(next.layers[layer.id].from);
        if (isNew) {
          const target =
            group === null
              ? layers
              : places(layers).get(ids.get(group.id)!)?.layer;
          const siblings = Array.isArray(target)
            ? target
            : target?.type === 'group'
              ? target.children
              : layers;
          const before = list
            .slice(0, i)
            .reverse()
            .map((item) => siblings.findIndex((s) => s.id === ids.get(item.id)))
            .find((index) => index >= 0);
          siblings.splice((before ?? -1) + 1, 0, {
            ...structuredClone(layer),
            id,
            ...(layer.type === 'group' ? { children: [] } : {}),
          } as CalqoLayer);
        }
        if (layer.type === 'group') add(layer.children, layer);
      });
    };
    add(fresh.layers, null);
  }

  layers = structuredClone(layers);
  for (const layer of flattenLayers(layers)) {
    const mask = layer.layerMask;
    if (mask?.kind === 'clip')
      mask.sourceId = ids.get(mask.sourceId) ?? mask.sourceId;
  }
  fitLayers(layers, locales, refit);

  const look = measureBoard(current);
  const edited = look.look !== made.look || look.assetId !== made.assetId;
  const locked = made.locks?.[BOARD]?.includes('style') ?? false;
  const keepLook =
    locked || (edited && !replace.has(choiceKey(current.id, BOARD, 'style')));
  if (keepLook)
    kept.push({
      layerId: BOARD,
      layer: current.name,
      aspect: 'style',
      conflict: next.look !== made.look || next.assetId !== made.assetId,
      locked,
    });
  const dressed = keepLook ? current : fresh;
  const { background, backgroundVariable, timing } = dressed;
  const board: CalqoArtboard = {
    ...current,
    name: current.name === made.name ? fresh.name : current.name,
    preset: fresh.preset,
    width: fresh.width,
    height: fresh.height,
    background,
    backgroundVariable,
    timing,
    layers,
    campaign: {
      ...next,
      layers: Object.fromEntries([
        ...Object.entries(next.layers).map(([id, entry]) => [
          ids.get(id)!,
          entry,
        ]),
      ]) as Record<string, Made>,
      ...(made.locks ? { locks: made.locks } : {}),
    },
  };
  // Absent rather than undefined, as in a saved project.
  if (!backgroundVariable) delete board.backgroundVariable;
  if (!timing) delete board.timing;
  return { board, kept, changes: compare(current, board) };
}

/** What applying a new version of a post changes on it. */
export function compare(before: CalqoArtboard, after: CalqoArtboard): Change[] {
  const out: Change[] = [];
  const was = places(before.layers);
  const now = places(after.layers);
  const a = measureBoard(before);
  const b = measureBoard(after);
  if (
    a.look !== b.look ||
    a.assetId !== b.assetId ||
    before.name !== after.name
  )
    out.push({ layerId: BOARD, layer: after.name, aspect: 'style' });
  for (const [id, { layer, parent }] of now) {
    const old = was.get(id);
    if (!old) {
      out.push({ layerId: id, layer: layer.name, aspect: 'added' });
      continue;
    }
    const m = measure(old.layer, old.parent);
    const n = measure(layer, parent);
    for (const aspect of differing(m, n)) {
      const words =
        aspect === 'content' &&
        old.layer.type === 'text' &&
        layer.type === 'text'
          ? changedWords(m, n).map((locale) => ({
              locale,
              before: (old.layer as typeof layer).text[locale] ?? '',
              after: layer.text[locale] ?? '',
            }))
          : undefined;
      out.push({
        layerId: id,
        layer: layer.name,
        aspect,
        ...(words?.length ? { words } : {}),
      });
    }
  }
  for (const [id, { layer }] of was)
    if (!now.has(id))
      out.push({ layerId: id, layer: layer.name, aspect: 'removed' });
  return out;
}
