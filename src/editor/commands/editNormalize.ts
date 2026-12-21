import { original, produce, type Draft } from 'immer';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ComponentDefinition,
  GroupLayer,
  TextLayer,
} from '@/lib/schema';
import { flattenLayers } from '@/editor/utils/layers';
import {
  applyAutoLayoutTree,
  hasAutoLayout,
  reorderByPosition,
} from '@/editor/layout/autoLayout';
import { carryRuns, remapRuns } from '@/editor/typography/textRuns';
import { dropStaleBindings } from '@/editor/brand/variables';
import { normalizeComponents, recordInstanceSizes } from '@/editor/components/components';

/** Follow-up fixes after an edit (1.2), applied in the same undo step:
 *
 * - styled ranges move with the text of their locale, whoever edited it (the
 *   inspector, the canvas, MCP or a translation), and a new locale picks up
 *   the emphasis it can;
 * - a colour or spacing set by hand away from its variable drops the link;
 * - component instances record overrides and follow their component, and
 *   edits to a main instance update the component;
 * - auto-layout groups reflow for the active locale, and a child dragged
 *   inside one reorders the flow.
 *
 * Returns replacement artboards (and components), or null when nothing needs
 * to change. */
export interface EditFixes {
  artboards: Map<string, CalqoArtboard>;
  components?: ComponentDefinition[];
}

export function normalizeEdit(
  before: CalqoProject | undefined,
  after: CalqoProject,
): EditFixes | null {
  const previous = new Map(before?.artboards.map((board) => [board.id, board]));
  const localeChanged = before?.activeContentLocale !== after.activeContentLocale;
  const oldMaps = new Map<string, Map<string, CalqoLayer>>();
  const oldLayers = (id: string) => {
    let map = oldMaps.get(id);
    if (!map) {
      const old = previous.get(id);
      map = new Map(old ? flattenLayers(old.layers).map((l) => [l.id, l]) : []);
      oldMaps.set(id, map);
    }
    return map;
  };

  let boards = after.artboards.map((board) => {
    if (previous.get(board.id) === board) return board;
    const old = oldLayers(board.id);
    return produce(board, (draft) => {
      const layers = draft.layers as Draft<CalqoLayer>[];
      remapLayerRuns(layers, old);
      dropStaleBindings(layers, old, after);
      reorderMovedChildren(layers, old);
      // A background set by hand no longer follows its colour variable.
      const bound = draft.backgroundVariable;
      if (bound) {
        const value = after.variables?.colors.find((v) => v.id === bound)?.value;
        if (
          value === undefined ||
          draft.background.type !== 'solid' ||
          draft.background.color.toLowerCase() !== value.toLowerCase()
        )
          delete draft.backgroundVariable;
      }
    });
  });

  const staged = boards.some((board, i) => board !== after.artboards[i])
    ? { ...after, artboards: boards }
    : after;
  const components = normalizeComponents(before, staged);
  if (components) boards = components.artboards;

  boards = boards.map((board, i) => {
    const touched = board !== after.artboards[i] || previous.get(board.id) !== board;
    const layoutBoard = hasAutoLayout(board.layers);
    if (!touched && !(localeChanged && layoutBoard)) return board;
    return produce(board, (draft) => {
      const layers = draft.layers as Draft<CalqoLayer>[];
      if (layoutBoard) applyAutoLayoutTree(layers, { locale: after.activeContentLocale });
      recordInstanceSizes(layers as CalqoLayer[]);
    });
  });

  const out = new Map<string, CalqoArtboard>();
  boards.forEach((board, i) => {
    if (board !== after.artboards[i]) out.set(board.id, board);
  });
  if (!out.size && !components?.components) return null;
  return { artboards: out, components: components?.components };
}

function remapLayerRuns(
  layers: Draft<CalqoLayer>[],
  oldLayers: Map<string, CalqoLayer>,
): void {
  for (const layer of layers) {
    if (layer.type === 'group') {
      remapLayerRuns(layer.children as Draft<CalqoLayer>[], oldLayers);
      continue;
    }
    if (layer.type !== 'text') continue;
    // Compare plain values: drafts never equal their originals.
    const plain = (original(layer) ?? layer) as TextLayer;
    if (!plain.runs) continue;
    const old = oldLayers.get(layer.id) as TextLayer | undefined;
    if (!old || old.text === plain.text) continue;
    const runs = { ...plain.runs };
    let changed = false;
    for (const [locale, value] of Object.entries(plain.text)) {
      const was = old.text[locale];
      if (was === value) continue;
      const current = runs[locale];
      if (was !== undefined) {
        // A command that rewrote the runs itself already placed them.
        if (!current || current !== old.runs?.[locale]) continue;
        const moved = remapRuns(current, was, value);
        if (moved.length) runs[locale] = moved;
        else delete runs[locale];
        changed = true;
      } else if (!current) {
        const source = Object.keys(runs).find(
          (key) => key !== locale && runs[key].length && plain.text[key] !== undefined,
        );
        if (!source) continue;
        const carried = carryRuns(plain.text[source], runs[source], value);
        if (carried.length) {
          runs[locale] = carried;
          changed = true;
        }
      }
    }
    if (!changed) continue;
    if (Object.keys(runs).length) layer.runs = runs as Draft<TextLayer>['runs'];
    else delete layer.runs;
  }
}

/** A flow child whose position changed without the order changing was
 * dragged: reorder the flow to match where it was dropped. */
function reorderMovedChildren(
  layers: Draft<CalqoLayer>[],
  oldLayers: Map<string, CalqoLayer>,
): void {
  for (const layer of layers) {
    if (layer.type !== 'group') continue;
    reorderMovedChildren(layer.children as Draft<CalqoLayer>[], oldLayers);
    if (!layer.layout) continue;
    const old = oldLayers.get(layer.id) as GroupLayer | undefined;
    if (!old?.layout || old.children === layer.children) continue;
    const ids = layer.children.map((c) => c.id).join('\u0000');
    if (ids !== old.children.map((c) => c.id).join('\u0000')) continue;
    const moved = layer.children.some((child, i) => {
      const was = old.children[i];
      return !child.layoutItem?.absolute && (child.x !== was.x || child.y !== was.y);
    });
    if (moved) reorderByPosition(layer as Draft<GroupLayer>);
  }
}
