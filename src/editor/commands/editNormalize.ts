import { original, produce, type Draft } from 'immer';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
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

/** Follow-up fixes after an edit (1.2), applied in the same undo step:
 *
 * - styled ranges move with the text of their locale, whoever edited it (the
 *   inspector, the canvas, MCP or a translation), and a new locale picks up
 *   the emphasis it can;
 * - auto-layout groups reflow for the active locale, and a child dragged
 *   inside one reorders the flow.
 *
 * Returns replacement artboards, or null when nothing needs to change. */
export function normalizeEdit(
  before: CalqoProject | undefined,
  after: CalqoProject,
): Map<string, CalqoArtboard> | null {
  const previous = new Map(before?.artboards.map((board) => [board.id, board]));
  const localeChanged = before?.activeContentLocale !== after.activeContentLocale;
  const out = new Map<string, CalqoArtboard>();
  for (const board of after.artboards) {
    const old = previous.get(board.id);
    const layoutBoard = hasAutoLayout(board.layers);
    if (old === board && !(localeChanged && layoutBoard)) continue;
    const oldLayers = old ? new Map(flattenLayers(old.layers).map((l) => [l.id, l])) : new Map<string, CalqoLayer>();
    const next = produce(board, (draft) => {
      remapLayerRuns(draft.layers as Draft<CalqoLayer>[], oldLayers);
      if (!layoutBoard) return;
      reorderMovedChildren(draft.layers as Draft<CalqoLayer>[], oldLayers);
      applyAutoLayoutTree(draft.layers as Draft<CalqoLayer>[], {
        locale: after.activeContentLocale,
      });
    });
    if (next !== board) out.set(board.id, next);
  }
  return out.size ? out : null;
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
