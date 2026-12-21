import { produce, type Draft } from 'immer';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ColorVariable,
  ComponentDefinition,
  SpacingVariable,
  TextLayer,
  TypographyStyle,
  VariableBindings,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { applyLayerPatch, flattenLayers } from '@/editor/utils/layers';
import { linkedUpdatePatch, type TypographyValues } from '@/editor/typography/typographyStyles';

/** Colour and spacing variables (1.2).
 *
 * Like linked typography styles, a bound layer keeps the resolved value and
 * a `variables` link per slot. Changing a variable rewrites every bound slot
 * in one edit, in artboards and in components. A slot edited by hand to
 * another value drops its link. */

export type VariableSlot = keyof VariableBindings;
export type VariableKind = 'color' | 'spacing';

export const COLOR_SLOTS = ['fill', 'stroke', 'text'] as const;
export const SPACING_SLOTS = ['gap', 'padding'] as const;

export function slotKind(slot: VariableSlot): VariableKind {
  return slot === 'gap' || slot === 'padding' ? 'spacing' : 'color';
}

/** Slots a layer can bind, in inspector order. */
export function slotsFor(layer: CalqoLayer): VariableSlot[] {
  switch (layer.type) {
    case 'shape':
      return layer.stroke ? ['fill', 'stroke'] : ['fill'];
    case 'svg':
      return ['fill'];
    case 'text':
    case 'list':
      return ['text'];
    case 'group':
      return layer.layout ? ['gap', 'padding'] : [];
    default:
      return [];
  }
}

export function readSlot(layer: CalqoLayer, slot: VariableSlot): string | number | undefined {
  switch (slot) {
    case 'fill':
      if (layer.type === 'shape') return layer.fill.type === 'solid' ? layer.fill.color : undefined;
      return layer.type === 'svg' ? layer.color : undefined;
    case 'stroke':
      return layer.type === 'shape' ? layer.stroke?.color : undefined;
    case 'text':
      return layer.type === 'text' || layer.type === 'list' ? layer.style.color : undefined;
    case 'gap':
      return layer.type === 'group' ? layer.layout?.gap : undefined;
    case 'padding': {
      if (layer.type !== 'group' || !layer.layout) return undefined;
      const { top, right, bottom, left } = layer.layout.padding;
      return Math.max(top, right, bottom, left);
    }
  }
}

/** Write a value into a slot. Mutates (drafts welcome). */
export function writeSlot(layer: CalqoLayer, slot: VariableSlot, value: string | number): void {
  if (slotKind(slot) === 'color' && typeof value === 'string') {
    if (slot === 'fill' && layer.type === 'shape') layer.fill = { type: 'solid', color: value };
    else if (slot === 'fill' && layer.type === 'svg') layer.color = value;
    else if (slot === 'stroke' && layer.type === 'shape' && layer.stroke) layer.stroke.color = value;
    else if (slot === 'text' && (layer.type === 'text' || layer.type === 'list')) {
      layer.style.color = value;
      const fill = layer.type === 'text' ? layer.textEffects?.fill : undefined;
      if (fill?.type === 'solid') fill.color = value;
    }
    return;
  }
  if (typeof value !== 'number' || layer.type !== 'group' || !layer.layout) return;
  if (slot === 'gap') layer.layout.gap = value;
  if (slot === 'padding')
    layer.layout.padding = { top: value, right: value, bottom: value, left: value };
}

function variableValue(project: Pick<CalqoProject, 'variables'>, slot: VariableSlot, id: string) {
  const list = slotKind(slot) === 'color' ? project.variables?.colors : project.variables?.spacing;
  return list?.find((variable) => variable.id === id)?.value;
}

const near = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number'
    ? Math.abs(a - b) < 0.01
    : String(a).toLowerCase() === String(b).toLowerCase();

/** Link a slot to a variable and apply its value. Mutates. */
export function bindSlot(
  layer: CalqoLayer,
  slot: VariableSlot,
  variable: ColorVariable | SpacingVariable | null,
): void {
  if (!variable) {
    if (layer.variables) delete layer.variables[slot];
  } else {
    writeSlot(layer, slot, variable.value);
    layer.variables = { ...layer.variables, [slot]: variable.id };
  }
  if (layer.variables && !Object.values(layer.variables).some(Boolean)) delete layer.variables;
}

/** Every layer tree in a project: artboards and component content. */
export function projectLayerTrees(
  project: CalqoProject | Draft<CalqoProject>,
): { board?: CalqoArtboard; def?: ComponentDefinition; layers: CalqoLayer[] }[] {
  return [
    ...project.artboards.map((board) => ({
      board: board as CalqoArtboard,
      layers: board.layers as CalqoLayer[],
    })),
    ...(project.components ?? []).map((def) => ({
      def: def as ComponentDefinition,
      layers: def.children as CalqoLayer[],
    })),
  ];
}

export interface VariableUse {
  artboardId?: string;
  artboardName?: string;
  componentName?: string;
  layerId?: string;
  layerName: string;
  slot: VariableSlot | 'background';
}

/** Where a variable is used. Component parts count once, not per instance. */
export function variableUses(project: CalqoProject, id: string): VariableUse[] {
  const out: VariableUse[] = [];
  for (const board of project.artboards)
    if (board.backgroundVariable === id)
      out.push({ artboardId: board.id, artboardName: board.name, layerName: board.name, slot: 'background' });
  for (const { board, def, layers } of projectLayerTrees(project)) {
    for (const layer of flattenLayers(layers)) {
      if (board && layer.componentKey) continue;
      for (const [slot, bound] of Object.entries(layer.variables ?? {}) as [VariableSlot, string][]) {
        if (bound !== id) continue;
        out.push({
          artboardId: board?.id,
          artboardName: board?.name,
          componentName: def?.name,
          layerId: board ? layer.id : undefined,
          layerName: layer.name,
          slot,
        });
      }
    }
    if (def?.variables)
      for (const [slot, bound] of Object.entries(def.variables) as [VariableSlot, string][])
        if (bound === id) out.push({ componentName: def.name, layerName: def.name, slot });
  }
  return out;
}

/** Ids of layers on an artboard that follow a variable (instance parts
 * included), for canvas outlines. */
export function boundLayerIds(layers: readonly CalqoLayer[], id: string): string[] {
  return flattenLayers(layers as CalqoLayer[])
    .filter((layer) => Object.values(layer.variables ?? {}).includes(id))
    .map((layer) => layer.id);
}

export interface VariableChange {
  kind: VariableKind;
  id: string;
  value: string | number;
  name?: string;
}

/** Apply variable changes to a project draft: the variable and every slot
 * bound to it. A spacing that a resize scaled moves by the same ratio. */
export function applyVariableChanges(
  draft: Draft<CalqoProject>,
  changes: readonly VariableChange[],
): void {
  for (const change of changes) {
    const list = (change.kind === 'color' ? draft.variables?.colors : draft.variables?.spacing) as
      | { id: string; name: string; value: string | number }[]
      | undefined;
    const variable = list?.find((entry) => entry.id === change.id);
    if (!variable) continue;
    const from = variable.value;
    variable.value = change.value;
    if (change.name?.trim()) variable.name = change.name.trim().slice(0, 64);
    const rewrite = (layer: CalqoLayer, slot: VariableSlot) => {
      if (change.kind === 'color') return writeSlot(layer, slot, change.value);
      const current = readSlot(layer, slot);
      if (typeof current !== 'number' || typeof from !== 'number' || typeof change.value !== 'number')
        return writeSlot(layer, slot, change.value);
      writeSlot(
        layer,
        slot,
        near(current, from) || from <= 0 ? change.value : (current * change.value) / from,
      );
    };
    for (const board of draft.artboards)
      if (change.kind === 'color' && board.backgroundVariable === change.id)
        board.background = { type: 'solid', color: String(change.value) };
    for (const { def, layers } of projectLayerTrees(draft)) {
      for (const layer of flattenLayers(layers))
        for (const [slot, bound] of Object.entries(layer.variables ?? {}) as [VariableSlot, string][])
          if (bound === change.id && slotKind(slot) === change.kind) rewrite(layer, slot);
      if (def?.variables && def.layout)
        for (const [slot, bound] of Object.entries(def.variables) as [VariableSlot, string][])
          if (bound === change.id && slotKind(slot) === change.kind)
            rewrite({ type: 'group', layout: def.layout, children: [] } as unknown as CalqoLayer, slot);
    }
  }
}

/** The project as it would be after the changes, for previews. */
export function withVariableChanges(
  project: CalqoProject,
  changes: readonly VariableChange[],
): CalqoProject {
  return produce(project, (draft) => applyVariableChanges(draft, changes));
}

/** Drop links from slots an edit set by hand to another value. `previous`
 * holds the layers before the edit. Mutates drafts. */
export function dropStaleBindings(
  layers: Draft<CalqoLayer>[],
  previous: Map<string, CalqoLayer>,
  project: Pick<CalqoProject, 'variables'>,
): void {
  for (const layer of flattenLayers(layers as CalqoLayer[])) {
    if (!layer.variables) continue;
    const old = previous.get(layer.id);
    if (!old) continue;
    for (const [slot, id] of Object.entries(layer.variables) as [VariableSlot, string][]) {
      if (!id) continue;
      const now = readSlot(layer, slot);
      const value = variableValue(project, slot, id);
      if (value === undefined) {
        delete layer.variables[slot];
        continue;
      }
      if (near(now, readSlot(old, slot)) || near(now, value)) continue;
      delete layer.variables[slot];
    }
    if (!Object.values(layer.variables).some(Boolean)) delete layer.variables;
  }
}

// --- Brand variables -------------------------------------------------------

export interface BrandVariables {
  colors?: { name: string; value: string }[];
  spacing?: { name: string; value: number }[];
  typography?: { name: string; style: TypographyValues }[];
}

export interface BrandChange {
  kind: VariableKind | 'typography';
  name: string;
  /** The project variable or style it updates; absent when it is new. */
  id?: string;
  from?: string | number | TypographyValues;
  to: string | number | TypographyValues;
}

const key = (name: string) => name.trim().toLowerCase();

/** What applying a brand would change in a project, matched by name. */
export function brandChanges(project: CalqoProject, brand: BrandVariables): BrandChange[] {
  const out: BrandChange[] = [];
  const colors = new Map(project.variables?.colors.map((v) => [key(v.name), v]));
  for (const entry of brand.colors ?? []) {
    const current = colors.get(key(entry.name));
    if (current && near(current.value, entry.value)) continue;
    out.push({ kind: 'color', name: entry.name, id: current?.id, from: current?.value, to: entry.value });
  }
  const spacing = new Map(project.variables?.spacing.map((v) => [key(v.name), v]));
  for (const entry of brand.spacing ?? []) {
    const current = spacing.get(key(entry.name));
    if (current && near(current.value, entry.value)) continue;
    out.push({ kind: 'spacing', name: entry.name, id: current?.id, from: current?.value, to: entry.value });
  }
  const styles = new Map(project.typographyStyles?.map((s) => [key(s.name), s]));
  for (const entry of brand.typography ?? []) {
    const current = styles.get(key(entry.name));
    if (current && JSON.stringify(current.style) === JSON.stringify(entry.style)) continue;
    out.push({ kind: 'typography', name: entry.name, id: current?.id, from: current?.style, to: entry.style });
  }
  return out;
}

/** Apply brand changes to a project draft in one go. */
export function applyBrandChanges(draft: Draft<CalqoProject>, changes: readonly BrandChange[]): void {
  draft.variables ??= { colors: [], spacing: [] };
  const updates: VariableChange[] = [];
  for (const change of changes) {
    if (change.kind === 'typography') {
      const next = change.to as TypographyValues;
      const def = change.id ? draft.typographyStyles?.find((s) => s.id === change.id) : undefined;
      if (!def) {
        draft.typographyStyles ??= [];
        draft.typographyStyles.push({
          id: createId('typo'),
          name: change.name.slice(0, 64),
          style: { ...next },
        } as TypographyStyle);
        continue;
      }
      const before = { ...def.style } as TypographyValues;
      def.style = { ...next };
      for (const { layers } of projectLayerTrees(draft))
        for (const layer of flattenLayers(layers))
          if (layer.type === 'text' && layer.typographyStyleId === def.id)
            applyLayerPatch(layer, {
              style: linkedUpdatePatch((layer as TextLayer).style, before, next),
            });
      continue;
    }
    if (change.id) {
      updates.push({ kind: change.kind, id: change.id, value: change.to as string | number });
      continue;
    }
    if (change.kind === 'color')
      draft.variables.colors.push({
        id: createId('color'),
        name: change.name.slice(0, 64),
        value: change.to as string,
      });
    else
      draft.variables.spacing.push({
        id: createId('space'),
        name: change.name.slice(0, 64),
        value: change.to as number,
      });
  }
  applyVariableChanges(draft, updates);
}

/** Layers on an artboard that brand changes would touch. */
export function brandAffectedIds(
  board: CalqoArtboard,
  changes: readonly BrandChange[],
): string[] {
  const ids = new Set<string>();
  for (const change of changes) {
    if (!change.id) continue;
    if (change.kind === 'typography') {
      for (const layer of flattenLayers(board.layers))
        if (layer.type === 'text' && layer.typographyStyleId === change.id) ids.add(layer.id);
    } else boundLayerIds(board.layers, change.id).forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** The project's variables in brand form, to save into a brand profile. */
export function brandVariablesOf(project: CalqoProject): BrandVariables {
  return {
    colors: project.variables?.colors.map(({ name, value }) => ({ name, value })) ?? [],
    spacing: project.variables?.spacing.map(({ name, value }) => ({ name, value })) ?? [],
    typography: project.typographyStyles?.map(({ name, style }) => ({ name, style: { ...style } })) ?? [],
  };
}
