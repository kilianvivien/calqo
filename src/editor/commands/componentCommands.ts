import type { Draft } from 'immer';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ColorVariable,
  GroupLayer,
  SpacingVariable,
} from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { createId } from '@/lib/utils/ids';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { findLayer, flattenLayers, updateLayer } from '@/editor/utils/layers';
import {
  collectInstances,
  createInstance,
  definitionFromGroup,
  findComponent,
  isInstance,
  stripComponentLinks,
} from '@/editor/components/components';
import {
  applyBrandChanges,
  applyVariableChanges,
  bindSlot,
  projectLayerTrees,
  type BrandChange,
  type VariableChange,
  type VariableKind,
  type VariableSlot,
} from '@/editor/brand/variables';
import { editProject, groupLayersInArtboard } from './projectCommands';

/** Commands for components and variables (1.2). Each is one undo step. */

function activeBoard(project: CalqoProject | Draft<CalqoProject>) {
  const id = selectionStore.getState().activeArtboardId ?? project.artboards[0]?.id;
  return project.artboards.find((board) => board.id === id) as CalqoArtboard | undefined;
}

// --- Components ------------------------------------------------------------

/** Turn the selection into a component. A single group becomes the main
 * instance; several top-level layers are grouped first. Returns the new
 * component id. */
export function createComponent(projectId: string, name?: string): string | null {
  const project = projectStore.getState().projects[projectId];
  const board = project && activeBoard(project);
  if (!project || !board) return null;
  if ((project.components?.length ?? 0) >= COLLECTION_LIMITS.components) return null;
  const ids = selectionStore.getState().selectedLayerIds;
  let groupId: string | undefined;
  let undoable = true;
  if (ids.length === 1) {
    const layer = findLayer(board.layers, ids[0]);
    if (layer?.type === 'group' && !layer.component) groupId = layer.id;
  } else {
    const top = board.layers.filter((layer) => ids.includes(layer.id));
    if (top.length < 2) return null;
    groupLayersInArtboard(projectId, board.id, ids, name?.trim() || 'Component');
    groupId = selectionStore.getState().selectedLayerIds[0];
    undoable = false;
  }
  if (!groupId) return null;
  const latest = projectStore.getState().projects[projectId];
  const group = latest && findLayer(activeBoard(latest)?.layers ?? [], groupId);
  if (group?.type !== 'group') return null;
  const id = createId('component');
  const def = definitionFromGroup(group, id, name?.trim() || group.name);
  editProject(
    projectId,
    (draft) => {
      const target = activeBoard(draft);
      if (!target) return;
      updateLayer(target.layers as CalqoLayer[], groupId, (layer) => {
        if (layer.type !== 'group') return;
        // Nested instances become plain content of the new component.
        layer.children.forEach(stripComponentLinks);
        for (const part of flattenLayers(layer.children)) part.componentKey = part.id;
        layer.component = { id, main: true, size: { w: layer.w, h: layer.h } };
        layer.name = def.name;
        draft.components ??= [];
        draft.components.push(def);
      });
    },
    { undoable },
  );
  return id;
}

/** Place a new instance of a component in the middle of the artboard. */
export function insertComponentInstance(projectId: string, componentId: string): string | null {
  const project = projectStore.getState().projects[projectId];
  const board = project && activeBoard(project);
  const def = project && findComponent(project, componentId);
  if (!board || !def) return null;
  const instance = createInstance(def, {
    x: Math.round((board.width - def.w) / 2),
    y: Math.round((board.height - def.h) / 2),
  });
  editProject(
    projectId,
    (draft) => {
      activeBoard(draft)?.layers.push(instance);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(instance.id);
  return instance.id;
}

function updateInstance(
  projectId: string,
  instanceId: string,
  fn: (instance: Draft<GroupLayer>, draft: Draft<CalqoProject>) => void,
) {
  editProject(
    projectId,
    (draft) => {
      for (const board of draft.artboards)
        updateLayer(board.layers as CalqoLayer[], instanceId, (layer) => {
          if (isInstance(layer)) fn(layer as Draft<GroupLayer>, draft);
        });
    },
    { undoable: true },
  );
}

/** Drop an instance's overrides, or the override of one part. */
export function resetComponentOverrides(projectId: string, instanceId: string, key?: string): void {
  updateInstance(projectId, instanceId, (instance) => {
    const component = instance.component!;
    if (key && component.overrides) {
      delete component.overrides[key];
      if (!Object.keys(component.overrides).length) delete component.overrides;
    } else delete component.overrides;
  });
}

/** Turn an instance into a plain group with the same content. */
export function detachComponentInstance(projectId: string, instanceId: string): void {
  updateInstance(projectId, instanceId, (instance) => stripComponentLinks(instance as GroupLayer));
}

/** Make an instance the main: its overrides are dropped, and from then on
 * its edits update the component. */
export function makeMainInstance(projectId: string, instanceId: string): void {
  editProject(
    projectId,
    (draft) => {
      let componentId: string | undefined;
      for (const board of draft.artboards)
        for (const layer of collectInstances(board.layers as CalqoLayer[]))
          if (layer.id === instanceId) componentId = layer.component.id;
      if (!componentId) return;
      for (const board of draft.artboards)
        for (const layer of collectInstances(board.layers as CalqoLayer[])) {
          if (layer.component.id !== componentId) continue;
          if (layer.id === instanceId) {
            layer.component.main = true;
            delete layer.component.overrides;
          } else delete layer.component.main;
        }
    },
    { undoable: true },
  );
}

/** Protect a part from instance overrides, or allow them again. */
export function setComponentPartFixed(
  projectId: string,
  componentId: string,
  key: string,
  fixed: boolean,
): void {
  editProject(
    projectId,
    (draft) => {
      const def = draft.components?.find((entry) => entry.id === componentId);
      if (!def) return;
      const set = new Set(def.fixed ?? []);
      if (fixed) set.add(key);
      else set.delete(key);
      if (set.size) def.fixed = [...set];
      else delete def.fixed;
    },
    { undoable: true },
  );
}

/** Not reachable from the interface yet. @public */
export function renameComponent(projectId: string, componentId: string, name: string): void {
  const trimmed = name.trim().slice(0, 64);
  if (!trimmed) return;
  editProject(
    projectId,
    (draft) => {
      const def = draft.components?.find((entry) => entry.id === componentId);
      if (def) def.name = trimmed;
    },
    { undoable: true },
  );
}

/** Delete a component. Its instances stay as plain groups. */
export function deleteComponent(projectId: string, componentId: string): void {
  editProject(
    projectId,
    (draft) => {
      if (!draft.components) return;
      draft.components = draft.components.filter((def) => def.id !== componentId);
      if (!draft.components.length) delete draft.components;
    },
    { undoable: true },
  );
}

/** Select the main instance of a component, switching artboards if needed. */
export function selectMainInstance(projectId: string, componentId: string): boolean {
  const project = projectStore.getState().projects[projectId];
  for (const board of project?.artboards ?? [])
    for (const layer of collectInstances(board.layers))
      if (layer.component.id === componentId && layer.component.main) {
        selectionStore.getState().setActiveArtboard(board.id);
        selectionStore.getState().selectOne(layer.id);
        return true;
      }
  return false;
}

// --- Variables -------------------------------------------------------------

export function addVariable(
  projectId: string,
  kind: VariableKind,
  name: string,
  value: string | number,
): string | null {
  const project = projectStore.getState().projects[projectId];
  const list = kind === 'color' ? project?.variables?.colors : project?.variables?.spacing;
  const limit = kind === 'color' ? COLLECTION_LIMITS.colors : COLLECTION_LIMITS.spacing;
  if (!project || (list?.length ?? 0) >= limit) return null;
  const id = createId(kind === 'color' ? 'color' : 'space');
  const trimmed = name.trim().slice(0, 64) || (kind === 'color' ? 'Colour' : 'Spacing');
  editProject(
    projectId,
    (draft) => {
      draft.variables ??= { colors: [], spacing: [] };
      if (kind === 'color')
        draft.variables.colors.push({ id, name: trimmed, value: String(value) });
      else draft.variables.spacing.push({ id, name: trimmed, value: Math.max(0, Number(value) || 0) });
    },
    { undoable: true },
  );
  return id;
}

/** Change variables and everything bound to them, in one undo step. */
export function updateVariables(projectId: string, changes: VariableChange[]): void {
  if (!changes.length) return;
  editProject(projectId, (draft) => applyVariableChanges(draft, changes), { undoable: true });
}

/** Delete a variable. Bound layers keep their current values. */
export function deleteVariable(projectId: string, kind: VariableKind, id: string): void {
  editProject(
    projectId,
    (draft) => {
      if (!draft.variables) return;
      if (kind === 'color')
        draft.variables.colors = draft.variables.colors.filter((v) => v.id !== id);
      else draft.variables.spacing = draft.variables.spacing.filter((v) => v.id !== id);
      for (const board of draft.artboards)
        if (board.backgroundVariable === id) delete board.backgroundVariable;
      const unbind = (owner: { variables?: Record<string, string | undefined> }) => {
        if (!owner.variables) return;
        for (const [slot, bound] of Object.entries(owner.variables))
          if (bound === id) delete owner.variables[slot];
        if (!Object.values(owner.variables).some(Boolean)) delete owner.variables;
      };
      for (const { def, layers } of projectLayerTrees(draft)) {
        flattenLayers(layers).forEach(unbind);
        if (def) unbind(def);
      }
    },
    { undoable: true },
  );
}

/** Link a layer slot on the active artboard to a variable, or unlink it. */
export function bindLayerVariable(
  projectId: string,
  layerId: string,
  slot: VariableSlot,
  variableId: string | null,
): void {
  editProject(
    projectId,
    (draft) => {
      const board = activeBoard(draft);
      if (!board) return;
      const list = (slot === 'gap' || slot === 'padding'
        ? draft.variables?.spacing
        : draft.variables?.colors) as (ColorVariable | SpacingVariable)[] | undefined;
      const variable = variableId ? list?.find((v) => v.id === variableId) : null;
      if (variableId && !variable) return;
      updateLayer(board.layers as CalqoLayer[], layerId, (layer) => bindSlot(layer, slot, variable ?? null));
    },
    { undoable: true },
  );
}

/** Link an artboard's solid background to a colour variable. */
export function bindBackgroundVariable(
  projectId: string,
  artboardId: string,
  variableId: string | null,
): void {
  editProject(
    projectId,
    (draft) => {
      const board = draft.artboards.find((entry) => entry.id === artboardId);
      if (!board) return;
      const variable = variableId
        ? draft.variables?.colors.find((v) => v.id === variableId)
        : undefined;
      if (variable) {
        board.background = { type: 'solid', color: variable.value };
        board.backgroundVariable = variable.id;
      } else delete board.backgroundVariable;
    },
    { undoable: true },
  );
}

/** Apply brand variables to the project in one undo step. */
export function applyBrandToProject(projectId: string, changes: BrandChange[]): void {
  if (!changes.length) return;
  editProject(projectId, (draft) => applyBrandChanges(draft, changes), { undoable: true });
}
