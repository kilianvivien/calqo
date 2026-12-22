import type { Draft } from 'immer';
import type {
  AutoLayout,
  CalqoLayer,
  CalqoProject,
  GroupLayer,
  LayoutGrid,
  TextLayer,
} from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { createId } from '@/lib/utils/ids';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import {
  applyLayerPatch,
  findLayer,
  flattenLayers,
  updateLayer,
} from '@/editor/utils/layers';
import {
  linkedUpdatePatch,
  pickTypography,
  typographyPatch,
  type TypographyValues,
} from '@/editor/typography/typographyStyles';
import { snapTextToBaseline } from '@/editor/layout/layoutGrid';
import {
  evenGapPositions,
  type SpacingSuggestion,
} from '@/editor/layout/spacingSuggestions';
import { editProject, groupLayersInArtboard } from './projectCommands';

/** Commands for typography and layout (1.2). Each is one undo step. */

function activeBoard(project: CalqoProject | Draft<CalqoProject>) {
  const id = selectionStore.getState().activeArtboardId ?? project.artboards[0]?.id;
  return project.artboards.find((board) => board.id === id);
}

function forEachText(
  project: Draft<CalqoProject>,
  fn: (layer: Draft<TextLayer>) => void,
) {
  // Component content too, so instances follow after the sync.
  for (const layers of [
    ...project.artboards.map((board) => board.layers),
    ...(project.components ?? []).map((def) => def.children),
  ])
    for (const layer of flattenLayers(layers as CalqoLayer[]))
      if (layer.type === 'text') fn(layer as Draft<TextLayer>);
}

// --- Typography styles ---------------------------------------------------

/** Save a text layer's typography as a new project style and link it. */
export function createTypographyStyle(
  projectId: string,
  layerId: string,
  name: string,
): string | null {
  const project = projectStore.getState().projects[projectId];
  const board = project && activeBoard(project);
  const layer = board && findLayer(board.layers, layerId);
  const trimmed = name.trim().slice(0, 64);
  if (!project || !layer || layer.type !== 'text' || !trimmed) return null;
  const styles = project.typographyStyles ?? [];
  if (styles.length >= COLLECTION_LIMITS.typographyStyles) return null;
  if (styles.some((style) => style.name === trimmed)) return null;
  const id = createId('typo');
  editProject(
    projectId,
    (draft) => {
      (draft.typographyStyles ??= []).push({
        id,
        name: trimmed,
        style: pickTypography(layer.style),
      });
      const target = activeBoard(draft);
      if (!target) return;
      updateLayer(target.layers as CalqoLayer[], layerId, (live) => {
        if (live.type === 'text') live.typographyStyleId = id;
      });
    },
    { undoable: true },
  );
  return id;
}

/** Link text layers (in the active artboard) to a style and apply it. */
export function linkTypographyStyle(
  projectId: string,
  layerIds: string[],
  styleId: string,
): void {
  editProject(
    projectId,
    (draft) => {
      const def = draft.typographyStyles?.find((style) => style.id === styleId);
      const board = activeBoard(draft);
      if (!def || !board) return;
      for (const id of layerIds)
        updateLayer(board.layers as CalqoLayer[], id, (layer) => {
          if (layer.type !== 'text') return;
          layer.typographyStyleId = styleId;
          applyLayerPatch(layer, { style: typographyPatch(def.style) });
        });
    },
    { undoable: true },
  );
}

/** Keep the layers' current look but stop following the style. */
export function detachTypographyStyle(projectId: string, layerIds: string[]): void {
  editProject(
    projectId,
    (draft) => {
      const board = activeBoard(draft);
      if (!board) return;
      for (const id of layerIds)
        updateLayer(board.layers as CalqoLayer[], id, (layer) => {
          if (layer.type === 'text') delete layer.typographyStyleId;
        });
    },
    { undoable: true },
  );
}

/** Change a style and every linked layer in the project. Values that a
 * layer had changed locally stay as they were, except sizes, which scale. */
export function updateTypographyStyle(
  projectId: string,
  styleId: string,
  next: TypographyValues,
  name?: string,
): void {
  editProject(
    projectId,
    (draft) => {
      const def = draft.typographyStyles?.find((style) => style.id === styleId);
      if (!def) return;
      const before = { ...def.style } as TypographyValues;
      def.style = { ...next };
      if (name?.trim()) def.name = name.trim().slice(0, 64);
      forEachText(draft, (layer) => {
        if (layer.typographyStyleId !== styleId) return;
        applyLayerPatch(layer as TextLayer, {
          style: linkedUpdatePatch(layer.style as TextLayer['style'], before, next),
        });
      });
    },
    { undoable: true },
  );
}

/** Reset a linked layer's typography to its style. */
export function resetToTypographyStyle(projectId: string, layerId: string): void {
  editProject(
    projectId,
    (draft) => {
      const board = activeBoard(draft);
      if (!board) return;
      updateLayer(board.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'text' || !layer.typographyStyleId) return;
        const def = draft.typographyStyles?.find((s) => s.id === layer.typographyStyleId);
        if (def) applyLayerPatch(layer, { style: typographyPatch(def.style) });
      });
    },
    { undoable: true },
  );
}

/** Not reachable from the interface yet. @public */
export function renameTypographyStyle(projectId: string, styleId: string, name: string): void {
  const trimmed = name.trim().slice(0, 64);
  if (!trimmed) return;
  editProject(
    projectId,
    (draft) => {
      const def = draft.typographyStyles?.find((style) => style.id === styleId);
      if (def && !draft.typographyStyles!.some((s) => s.id !== styleId && s.name === trimmed))
        def.name = trimmed;
    },
    { undoable: true },
  );
}

/** Delete a style. Linked layers keep their look and are detached. */
export function deleteTypographyStyle(projectId: string, styleId: string): void {
  editProject(
    projectId,
    (draft) => {
      draft.typographyStyles = draft.typographyStyles?.filter((s) => s.id !== styleId);
      if (!draft.typographyStyles?.length) delete draft.typographyStyles;
      forEachText(draft, (layer) => {
        if (layer.typographyStyleId === styleId) delete layer.typographyStyleId;
      });
    },
    { undoable: true },
  );
}

// --- Auto-layout ---------------------------------------------------------

export const DEFAULT_AUTO_LAYOUT: AutoLayout = {
  direction: 'vertical',
  gap: 24,
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  align: 'start',
  width: 'fixed',
  height: 'hug',
};

/** Guess the flow from how the layers sit: wider spread across than down
 * means a row. Gaps start from the current average spacing. */
export function inferAutoLayout(layers: readonly CalqoLayer[]): AutoLayout {
  if (layers.length < 2) return DEFAULT_AUTO_LAYOUT;
  const spreadX = Math.max(...layers.map((l) => l.x)) - Math.min(...layers.map((l) => l.x));
  const spreadY = Math.max(...layers.map((l) => l.y)) - Math.min(...layers.map((l) => l.y));
  const direction = spreadX > spreadY ? 'horizontal' : 'vertical';
  const sorted = [...layers].sort((a, b) =>
    direction === 'vertical' ? a.y - b.y : a.x - b.x,
  );
  const gaps = sorted
    .slice(1)
    .map((layer, i) =>
      direction === 'vertical'
        ? layer.y - (sorted[i].y + sorted[i].h)
        : layer.x - (sorted[i].x + sorted[i].w),
    )
    .filter((gap) => gap >= 0);
  const gap = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 24;
  return {
    ...DEFAULT_AUTO_LAYOUT,
    direction,
    gap,
    width: direction === 'vertical' ? 'fixed' : 'hug',
  };
}

/** Group the selected top-level layers into an auto-layout group, in flow
 * order, or turn an already selected group into one. */
export function addAutoLayout(projectId: string): void {
  const project = projectStore.getState().projects[projectId];
  const board = project && activeBoard(project);
  if (!project || !board) return;
  const ids = selectionStore.getState().selectedLayerIds;
  if (ids.length === 1) {
    const layer = findLayer(board.layers, ids[0]);
    if (layer?.type === 'group' && !layer.layout) {
      setAutoLayout(projectId, layer.id, inferAutoLayout(layer.children));
    }
    return;
  }
  const top = board.layers.filter((layer) => ids.includes(layer.id));
  if (top.length < 2) return;
  const layout = inferAutoLayout(top);
  groupLayersInArtboard(projectId, board.id, ids, 'Auto layout');
  const groupId = selectionStore.getState().selectedLayerIds[0];
  editProject(projectId, (draft) => {
    const target = activeBoard(draft);
    if (!target) return;
    updateLayer(target.layers as CalqoLayer[], groupId, (group) => {
      if (group.type !== 'group') return;
      // Flow order follows the layout on screen, not the stacking order.
      const axis = layout.direction === 'vertical' ? 'y' : 'x';
      group.children = [...group.children].sort((a, b) => a[axis] - b[axis]);
      group.layout = layout;
    });
  });
}

export function setAutoLayout(
  projectId: string,
  groupId: string,
  layout: AutoLayout | null,
): void {
  editProject(
    projectId,
    (draft) => {
      const board = activeBoard(draft);
      if (!board) return;
      updateLayer(board.layers as CalqoLayer[], groupId, (layer) => {
        if (layer.type !== 'group') return;
        if (layout && !layer.layout) {
          const axis = layout.direction === 'vertical' ? 'y' : 'x';
          (layer as Draft<GroupLayer>).children = [...layer.children].sort(
            (a, b) => a[axis] - b[axis],
          ) as GroupLayer['children'];
        }
        applyLayerPatch(layer, { layout });
      });
    },
    { undoable: true },
  );
}

// --- Layout grid ---------------------------------------------------------

export function setLayoutGrid(
  projectId: string,
  artboardId: string,
  grid: LayoutGrid | null,
): void {
  editProject(
    projectId,
    (draft) => {
      const board = draft.artboards.find((candidate) => candidate.id === artboardId);
      if (!board) return;
      if (grid) board.layoutGrid = grid;
      else delete board.layoutGrid;
    },
    { undoable: true },
  );
}

/** Put a text layer's baselines on the artboard's baseline grid. */
export function snapTextToBaselineGrid(projectId: string, layerId: string): boolean {
  const project = projectStore.getState().projects[projectId];
  const board = project && activeBoard(project);
  const layer = board && findLayer(board.layers, layerId);
  const grid = board?.layoutGrid;
  if (!layer || layer.type !== 'text' || !grid?.baseline) return false;
  const top = board.layers.some((candidate) => candidate.id === layerId);
  const fit = snapTextToBaseline(top ? layer.y : 0, layer.style, grid);
  if (!fit) return false;
  editProject(
    projectId,
    (draft) => {
      const target = activeBoard(draft);
      if (!target) return;
      updateLayer(target.layers as CalqoLayer[], layerId, (live) => {
        if (live.type !== 'text') return;
        live.style.lineHeight = fit.lineHeight;
        if (top) live.y = fit.y;
        // Baselines only line up from the top of the box.
        live.style.verticalAlign = 'top';
      });
    },
    { undoable: true },
  );
  return true;
}

// --- Spacing suggestions -------------------------------------------------

export function applySpacingSuggestion(projectId: string, suggestion: SpacingSuggestion): void {
  editProject(
    projectId,
    (draft) => {
      const board = activeBoard(draft);
      if (!board) return;
      const layers = board.layers as CalqoLayer[];
      if (suggestion.kind === 'widow') {
        updateLayer(layers, suggestion.layerId, (layer) => {
          if (layer.type === 'text') layer.style.textWrap = 'balance';
        });
        return;
      }
      const stack = suggestion.layerIds
        .map((id) => layers.find((layer) => layer.id === id))
        .filter((layer): layer is CalqoLayer => Boolean(layer));
      if (stack.length !== suggestion.layerIds.length) return;
      const positions = evenGapPositions(stack, suggestion.target);
      for (const layer of stack) {
        const y = positions.get(layer.id);
        if (y !== undefined) layer.y = y;
      }
    },
    { undoable: true },
  );
}
