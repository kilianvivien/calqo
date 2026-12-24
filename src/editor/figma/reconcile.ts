import type {
  BoardTransfer,
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ComponentDefinition,
  GroupLayer,
  ItemTransfer,
  TextLayer,
} from '@/lib/schema';
import { isInstance, syncInstance } from '@/editor/components/components';
import {
  applyVariableChanges,
  readSlot,
  writeSlot,
  type VariableSlot,
} from '@/editor/brand/variables';
import { cloneLayerWithNewIds, flattenLayers } from '@/editor/utils/layers';
import {
  BOARD,
  type FigmaBoard,
  type FigmaDesign,
  type Origin,
} from './fromFigma';
import { ASPECTS, changedAspects, sha256, type Aspect } from './hash';
import { hashBoard, hashDefinition, hashLayer, hashLayers } from './layerHash';

/**
 * Brings a design from Figma into a project. The first time everything is new.
 * After that, the hashes from the last transfer tell which side changed what:
 * a change on one side is taken over, and a change on both is a conflict that
 * the user decides. Layers keep their IDs, so animation, other languages and
 * everything else that only Calqo knows stays.
 */

export type Choice = 'keep' | 'replace' | 'duplicate';
export interface Change {
  /** The same at every run, to look up the user's choice. */
  key: string;
  name: string;
  kind: 'layer' | 'board' | 'component' | 'variable';
  /** `restored` was deleted in Calqo and changed in Figma. */
  what: 'added' | 'changed' | 'removed' | 'restored';
  aspects: Aspect[];
  /** Calqo's own change is in the way, and these are the ways out. */
  choices?: Choice[];
}
export interface Reconciled {
  project: CalqoProject;
  changes: Change[];
}
type Choices = ReadonlyMap<string, Choice>;

const mark = (value: string | number) => sha256(String(value)).slice(0, 12);
const DECIDED: Aspect[] = ['place', 'content', 'look'];
const has = (list: Aspect[], ...some: Aspect[]) =>
  some.some((aspect) => list.includes(aspect));

/** Pick the hash of each aspect from one of two hashes. */
const mixHashes = (
  a: string,
  b: string,
  takeB: (aspect: Aspect) => boolean,
) => {
  const [x, y] = [a.split('.'), b.split('.')];
  return ASPECTS.map((aspect, i) => (takeB(aspect) ? y[i] : x[i])).join('.');
};

// --- Variables, styles and components ----------------------------------------

class Shared {
  readonly changes: Change[] = [];
  /** Final ID by the ID in the design. */
  private readonly variables = new Map<string, string>();
  private readonly components = new Map<string, string>();

  constructor(
    readonly project: CalqoProject,
    private readonly design: FigmaDesign,
    private readonly locale: string,
    private readonly choices: Choices,
    /** Update what came from the same place, rather than add next to it. */
    private readonly update: boolean,
  ) {
    this.addVariables();
    if (design.styles.length)
      project.typographyStyles = [
        ...(project.typographyStyles ?? []),
        ...design.styles,
      ];
    for (const { layers } of this.trees()) this.rebind(layers);
    this.addComponents();
  }

  private trees() {
    return [
      ...this.design.boards,
      ...this.design.components.map(({ def }) => ({ layers: def.children })),
    ];
  }

  private decide(
    change: Omit<Change, 'choices'>,
    conflict: boolean,
  ): 'keep' | 'replace' {
    this.changes.push({
      ...change,
      ...(conflict ? { choices: ['keep', 'replace'] } : {}),
    });
    if (!conflict) return 'replace';
    return this.choices.get(change.key) === 'replace' ? 'replace' : 'keep';
  }

  private addVariables() {
    const { project, design } = this;
    if (!design.variables.length) return;
    const own = (project.variables ??= { colors: [], spacing: [] });
    for (const found of design.variables) {
      const list: {
        id: string;
        name: string;
        value: string | number;
        transfer?: ItemTransfer;
      }[] = found.kind === 'color' ? own.colors : own.spacing;
      const equal = (value: string | number) =>
        String(value).toLowerCase() === String(found.value).toLowerCase();
      const remote = mark(found.value);
      const linked = list.find(
        (entry) =>
          entry.transfer?.source === found.source || entry.id === found.link,
      );
      const match =
        linked && (this.update || equal(linked.value))
          ? linked
          : list.find((e) => e.name === found.name && equal(e.value));
      if (!match) {
        const names = new Set(list.map((entry) => entry.name));
        let name = found.name;
        for (let i = 2; names.has(name); i++)
          name = `${found.name.slice(0, 58)} ${i}`;
        list.push({
          id: found.id,
          name,
          value: found.value,
          transfer: {
            app: 'figma',
            source: found.source,
            remote,
            local: remote,
          },
        });
        this.variables.set(found.id, found.id);
        continue;
      }
      this.variables.set(found.id, match.id);
      const was = match.transfer;
      let local = was?.local ?? mark(match.value);
      if (!equal(match.value) && remote !== was?.remote) {
        const choice = this.decide(
          {
            key: `variable:${match.id}`,
            name: match.name,
            kind: 'variable',
            what: 'changed',
            aspects: ['content'],
          },
          !was || was.local !== mark(match.value),
        );
        if (choice === 'replace') {
          applyVariableChanges(project, [
            { kind: found.kind, id: match.id, value: found.value },
          ]);
          local = remote;
        }
      } else if (equal(match.value)) local = remote;
      match.transfer = { app: 'figma', source: found.source, remote, local };
    }
  }

  /** Point bound colors and spacing at the project's variables. */
  private rebind(layers: CalqoLayer[]) {
    const values = new Map<string, string | number>();
    for (const list of [
      this.project.variables?.colors ?? [],
      this.project.variables?.spacing ?? [],
    ])
      for (const { id, value } of list) values.set(id, value);
    for (const layer of flattenLayers(layers))
      for (const [slot, id] of Object.entries(layer.variables ?? {})) {
        const final = this.variables.get(id);
        const value = final && values.get(final);
        if (!final || value === undefined) continue;
        layer.variables![slot as VariableSlot] = final;
        if (readSlot(layer, slot as VariableSlot) !== value)
          writeSlot(layer, slot as VariableSlot, value);
      }
  }

  private addComponents() {
    const { project, design, locale } = this;
    if (!design.components.length) return;
    const list = (project.components ??= []);
    for (const { def, source, remote, link } of design.components) {
      if (def.variables)
        for (const [slot, id] of Object.entries(def.variables))
          def.variables[slot as VariableSlot] = this.variables.get(id) ?? id;
      const found = list.find(
        (entry) =>
          entry.transfer?.source === source || entry.id === link?.component,
      );
      const was = found && (found.transfer ?? link);
      const now = found && hashDefinition(found, locale);
      if (!found || !was || !now || (!this.update && remote !== was.remote)) {
        def.transfer = {
          app: 'figma',
          source,
          remote,
          local: hashDefinition(def, locale),
        };
        list.push(def);
        this.components.set(def.id, def.id);
        continue;
      }
      this.components.set(def.id, found.id);
      let { local } = was;
      if (remote !== was.remote) {
        const choice = this.decide(
          {
            key: `component:${found.id}`,
            name: found.name,
            kind: 'component',
            what: 'changed',
            aspects: ['look'],
          },
          now !== was.local,
        );
        if (choice === 'replace') {
          const next = withLanguages(found, def);
          list[list.indexOf(found)] = next;
          local = hashDefinition(next, locale);
          for (const board of project.artboards)
            board.layers = syncAll(board.layers, next);
        }
      }
      const at = list.findIndex((entry) => entry.id === found.id);
      list[at] = {
        ...list[at],
        transfer: { app: 'figma', source, remote, local },
      };
    }
    // Instances in the design were made from its own components.
    const resolve = (layers: CalqoLayer[]): CalqoLayer[] =>
      layers.map((layer) => {
        if (layer.type !== 'group') return layer;
        if (!isInstance(layer))
          return { ...layer, children: resolve(layer.children) };
        const id = this.components.get(layer.component.id);
        const own = list.find((entry) => entry.id === id);
        if (!own) return layer;
        return syncInstance(
          { ...layer, component: { ...layer.component, id: own.id } },
          own,
        );
      });
    for (const board of design.boards) board.layers = resolve(board.layers);
  }
}

/** A component as it is in Figma now, with what Figma does not know. */
function withLanguages(
  old: ComponentDefinition,
  now: ComponentDefinition,
): ComponentDefinition {
  const before = new Map(flattenLayers(old.children).map((l) => [l.id, l]));
  const next: ComponentDefinition = {
    ...now,
    id: old.id,
    ...(old.source ? { source: old.source } : {}),
  };
  const parts = flattenLayers(next.children);
  for (const layer of parts) {
    const was = before.get(layer.id);
    if (was?.type === 'text' && layer.type === 'text') addLanguages(layer, was);
  }
  const fixed = old.fixed?.filter((id) => parts.some((part) => part.id === id));
  if (fixed?.length) next.fixed = fixed;
  return next;
}
function addLanguages(layer: TextLayer, from: TextLayer) {
  layer.text = { ...from.text, ...layer.text };
  const runs = { ...from.runs, ...layer.runs };
  if (Object.keys(runs).length) layer.runs = runs;
}

const syncAll = (
  layers: CalqoLayer[],
  def: ComponentDefinition,
): CalqoLayer[] =>
  layers.map((layer) => {
    if (layer.type !== 'group') return layer;
    if (isInstance(layer))
      return layer.component.id === def.id ? syncInstance(layer, def) : layer;
    return { ...layer, children: syncAll(layer.children, def) };
  });

// --- Artboards ---------------------------------------------------------------

type Entry = BoardTransfer['layers'][string];

/** What to remember of a board that is all new. */
function recordOf(
  board: CalqoArtboard,
  origins: Map<string, Origin>,
  locale: string,
): BoardTransfer['layers'] {
  const hashes = hashLayers(board.layers, locale);
  const layers: BoardTransfer['layers'] = {};
  for (const layer of flattenLayers(board.layers)) {
    const origin = origins.get(layer.id);
    if (origin)
      layers[layer.id] = {
        node: origin.node,
        remote: origin.remote,
        local: hashes.get(layer.id)!,
      };
  }
  const own = origins.get(BOARD);
  if (own)
    layers[BOARD] = {
      node: own.node,
      remote: own.remote,
      local: hashBoard(board),
    };
  return layers;
}

const transferOf = (
  board: FigmaBoard,
  locale: string,
  layers: BoardTransfer['layers'],
): BoardTransfer => ({
  app: 'figma',
  source: board.source,
  revision: board.revision,
  locale,
  layers,
});

/** What the layers were at the last transfer. */
function lastTransfer(
  board: CalqoArtboard,
  incoming: FigmaBoard,
): BoardTransfer['layers'] {
  if (board.transfer?.source === incoming.source) return board.transfer.layers;
  // First time back from Figma: the plugin kept what Calqo sent.
  const entries: BoardTransfer['layers'] = {};
  const { link } = incoming;
  if (link?.board !== board.id) return entries;
  for (const [id, local] of Object.entries(link.layers))
    entries[id] = { node: `sent:${id}`, remote: '', local };
  for (const { node, link: sent } of incoming.origins.values())
    if (sent) entries[sent.layer] = { ...sent, node };
  return entries;
}

/** Settings of a layer that Figma has no equal for. They stay when it says
 * nothing about them. */
const OURS = new Set([
  'filters',
  'sticker',
  'frame',
  'brushStyle',
  'pointWidths',
  'tension',
  'textEffects',
  'autoFit',
]);
const APART = new Set([
  ...['id', 'type', 'x', 'y', 'w', 'h', 'rotation', 'resizeHints'],
  ...['layoutItem', 'children', 'component', 'text', 'runs', 'assetId', 'fit'],
  ...['crop', 'focalPoint', 'rasterEdits', 'backgroundRemoval', 'animation'],
  ...['role', 'resizeLink', 'componentKey', 'overflow', 'items'],
]);
const GEOMETRY = [
  ...['shape', 'pathSegments', 'fillRule', 'points', 'polygon', 'arrow'],
  ...['cornerRadius', 'cornerRadii'],
];
const FIGMA_EFFECTS = ['dropShadow', 'innerShadow'];

type Loose = CalqoLayer & Record<string, unknown>;

function takeLook(mine: CalqoLayer, theirs: CalqoLayer): CalqoLayer {
  const next = { ...mine } as Loose;
  const from = theirs as Loose;
  if (mine.type !== theirs.type) {
    for (const name of ['name', 'opacity', 'visible', 'locked', 'blendMode'])
      if (from[name] === undefined) delete next[name];
      else next[name] = from[name];
    return next;
  }
  const skip = new Set(APART);
  if (mine.type === 'shape' && theirs.type === 'shape') {
    if (mine.fill.type === 'image' && theirs.fill.type === 'image')
      skip.add('fill');
    // Figma holds polygons and lines as paths. Keep ours if it is as large.
    if (
      mine.shape !== 'path' &&
      theirs.shape === 'path' &&
      Math.abs(mine.w - theirs.w) < 1 &&
      Math.abs(mine.h - theirs.h) < 1
    )
      GEOMETRY.forEach((name) => skip.add(name));
  }
  for (const name of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    if (skip.has(name)) continue;
    if (from[name] !== undefined) next[name] = from[name];
    else if (
      !OURS.has(name) &&
      !(name === 'layerMask' && mine.layerMask?.kind !== 'clip')
    )
      delete next[name];
  }
  const kept = mine.effects?.stack?.filter(
    (fx) => !FIGMA_EFFECTS.includes(fx.type),
  );
  if (kept?.length)
    next.effects = {
      ...theirs.effects,
      stack: [...(theirs.effects?.stack ?? []), ...kept].slice(0, 16),
    };
  if (mine.type === 'text' && theirs.type === 'text') {
    const { kerningPairs, textWrap, opticalAlign, shadow } = mine.style;
    (next as unknown as TextLayer).style = {
      ...theirs.style,
      ...(kerningPairs ? { kerningPairs } : {}),
      ...(textWrap ? { textWrap } : {}),
      ...(opticalAlign ? { opticalAlign } : {}),
      ...(shadow ? { shadow } : {}),
    };
  }
  return next;
}

function takeContent(
  mine: CalqoLayer,
  theirs: CalqoLayer,
  from: string,
): CalqoLayer {
  const { id, animation, role, resizeLink } = mine;
  if (mine.type !== theirs.type)
    return {
      ...theirs,
      id,
      x: mine.x,
      y: mine.y,
      w: mine.w,
      h: mine.h,
      ...(animation ? { animation } : {}),
      ...(role ? { role } : {}),
      ...(resizeLink ? { resizeLink } : {}),
    } as CalqoLayer;
  if (mine.type === 'text' && theirs.type === 'text') {
    const next = {
      ...mine,
      text: { ...mine.text, ...theirs.text },
      runs: { ...mine.runs, ...theirs.runs },
    };
    for (const locale of Object.keys(theirs.text))
      if (!theirs.runs?.[locale]) delete next.runs[locale];
    const { runs, overflow: _, ...rest } = next;
    return (Object.keys(runs).length ? { ...rest, runs } : rest) as TextLayer;
  }
  if (mine.type === 'image' && theirs.type === 'image') {
    const {
      crop: _,
      focalPoint: __,
      rasterEdits: ___,
      backgroundRemoval: ____,
      ...rest
    } = mine;
    const { assetId, fit, crop, focalPoint } = theirs;
    return {
      ...rest,
      assetId,
      fit,
      ...(crop ? { crop } : {}),
      ...(focalPoint ? { focalPoint } : {}),
    };
  }
  if (mine.type === 'shape' && theirs.type === 'shape')
    return { ...mine, fill: theirs.fill };
  if (mine.type === 'group' && theirs.type === 'group') {
    if (!theirs.component) {
      if (!mine.component) return mine;
      // No longer an instance. Its layers are put in one by one.
      const { component: _, ...rest } = mine;
      return { ...rest, children: [] };
    }
    const overrides = { ...theirs.component.overrides };
    if (mine.component?.id === theirs.component.id)
      for (const [key, was] of Object.entries(mine.component.overrides ?? {})) {
        const text = { ...was.text, ...overrides[key]?.text };
        const runs = { ...was.runs, ...overrides[key]?.runs };
        // The language that came from Figma follows Figma.
        if (overrides[key]?.text?.[from] === undefined) delete text[from];
        if (!overrides[key]?.runs?.[from]) delete runs[from];
        if (Object.keys(text).length || Object.keys(runs).length)
          overrides[key] = {
            ...overrides[key],
            ...(Object.keys(text).length ? { text } : {}),
            ...(Object.keys(runs).length ? { runs } : {}),
          };
      }
    return {
      ...mine,
      children: theirs.children,
      component: {
        ...theirs.component,
        ...(mine.component?.main ? { main: true } : {}),
        ...(Object.keys(overrides).length ? { overrides } : {}),
      },
    };
  }
  return mine;
}

function takePlace(
  mine: CalqoLayer,
  theirs: CalqoLayer,
  pad: Origin['pad'],
): CalqoLayer {
  const { resizeHints: _, layoutItem: __, ...rest } = mine;
  const { x, y, w, h, rotation, resizeHints, layoutItem } = theirs;
  // The picture of a layer reaches past its box by this much.
  const [left, top, right, bottom] =
    pad && mine.type !== theirs.type ? pad : [0, 0, 0, 0];
  return {
    ...rest,
    x: x + left,
    y: y + top,
    w: Math.max(1, w - left - right),
    h: Math.max(1, h - top - bottom),
    rotation,
    ...(resizeHints ? { resizeHints } : {}),
    ...(layoutItem ? { layoutItem } : {}),
  } as CalqoLayer;
}

function mergeBoard(
  board: CalqoArtboard,
  incoming: FigmaBoard,
  locale: string,
  choices: Choices,
  changes: Change[],
): CalqoArtboard {
  const last = lastTransfer(board, incoming);
  const byNode = new Map(Object.entries(last).map(([id, e]) => [e.node, id]));
  const nodes = new Set([...incoming.origins.values()].map((o) => o.node));
  const hashes = hashLayers(board.layers, locale);

  /** The layers by ID, with the containers' contents apart from them. */
  const layers = new Map<string, CalqoLayer>();
  const inside = new Map<string, string[]>([[BOARD, []]]);
  const parentOf = new Map<string, string>();
  const take = (list: CalqoLayer[], parent: string) => {
    for (const layer of list) {
      layers.set(layer.id, layer);
      parentOf.set(layer.id, parent);
      inside.get(parent)!.push(layer.id);
      if (layer.type === 'group' && !layer.component) {
        inside.set(layer.id, []);
        take(layer.children, layer.id);
      }
    }
  };
  take(board.layers, BOARD);
  const move = (id: string, parent: string) => {
    const from = inside.get(parentOf.get(id) ?? '');
    if (from?.includes(id)) from.splice(from.indexOf(id), 1);
    parentOf.set(id, parent);
    const list = inside.get(parent)!;
    if (!list.includes(id)) list.push(id);
  };
  const drop = (id: string) => {
    for (const child of [...(inside.get(id) ?? [])]) drop(child);
    const from = inside.get(parentOf.get(id) ?? '');
    if (from?.includes(id)) from.splice(from.indexOf(id), 1);
    inside.delete(id);
    layers.delete(id);
  };
  const orderBefore = new Map(
    [...inside].map(([id, list]) => [id, list.slice()]),
  );

  /** Hashes to remember, by layer, for the aspects that did not come from
   * Figma this time. Empty means as the layer is now. */
  const kept = new Map<string, { local: string; aspects: Aspect[] }>();
  const entries = new Map<string, Omit<Entry, 'local'>>();
  /** Final ID by the ID in the design. */
  const final = new Map<string, string>([[BOARD, BOARD]]);
  const placed = new Set<string>();
  const fresh = new Set<string>();
  const gone = new Map<string, Entry>();
  let { width, height, background, backgroundVariable } = board;

  const decide = (change: Omit<Change, 'choices'>, options: Choice[]) => {
    changes.push({ ...change, choices: options });
    const choice = choices.get(change.key);
    return choice && options.includes(choice) ? choice : 'keep';
  };

  const own = incoming.origins.get(BOARD);
  if (own) {
    const was = last[BOARD];
    const theirs = changedAspects(was?.remote ?? '', own.remote).filter((a) =>
      DECIDED.includes(a),
    );
    const now = hashBoard(board);
    const same = changedAspects(now, hashBoard({ ...incoming, layers: [] }));
    const wanted = was ? theirs.filter((a) => same.includes(a)) : [];
    const changed = was ? changedAspects(was.local, now) : [];
    let taken = wanted;
    if (wanted.length) {
      const change = {
        key: `board:${board.id}`,
        name: board.name,
        kind: 'board' as const,
        what: 'changed' as const,
        aspects: wanted,
      };
      if (wanted.some((aspect) => changed.includes(aspect))) {
        if (decide(change, ['keep', 'replace']) === 'keep')
          taken = wanted.filter((aspect) => !changed.includes(aspect));
      } else changes.push(change);
    }
    if (has(taken, 'place')) ({ width, height } = incoming);
    if (has(taken, 'look', 'content'))
      ({ background, backgroundVariable } = incoming);
    kept.set(BOARD, {
      local: was?.local ?? now,
      aspects: was ? changed.filter((aspect) => !taken.includes(aspect)) : [],
    });
    entries.set(BOARD, { node: own.node, remote: own.remote });
  }

  const add = (layer: CalqoLayer, parent: string, id = layer.id) => {
    const shell = { ...layer, id } as CalqoLayer;
    if (shell.type === 'group' && !shell.component) {
      shell.children = [];
      inside.set(id, inside.get(id) ?? []);
    }
    layers.set(id, shell);
    move(id, parent);
    final.set(layer.id, id);
    fresh.add(id);
    placed.add(id);
    const origin = incoming.origins.get(layer.id);
    if (origin) entries.set(id, { node: origin.node, remote: origin.remote });
    kept.set(id, { local: '', aspects: [] });
  };
  /** Whether anything in a layer that was deleted here changed there. */
  const touched = (layer: CalqoLayer): boolean => {
    const origin = incoming.origins.get(layer.id);
    const id = origin && byNode.get(origin.node);
    const moved =
      !!origin &&
      (!id ||
        (last[id].remote !== '' &&
          changedAspects(last[id].remote, origin.remote).length > 0));
    return (
      moved ||
      (layer.type === 'group' &&
        !layer.component &&
        layer.children.some(touched))
    );
  };
  const forget = (layer: CalqoLayer) => {
    const origin = incoming.origins.get(layer.id);
    const id = origin && byNode.get(origin.node);
    if (origin && !(id && layers.has(id)))
      gone.set(id ?? layer.id, {
        node: origin.node,
        remote: origin.remote,
        local: id ? last[id].local : origin.remote,
      });
    if (layer.type === 'group' && !layer.component)
      layer.children.forEach(forget);
  };

  const visit = (list: CalqoLayer[], above: CalqoLayer | null) => {
    const parent = above ? final.get(above.id) : BOARD;
    for (const theirs of list) {
      if (!parent) return;
      const origin = incoming.origins.get(theirs.id);
      const id = origin && byNode.get(origin.node);
      const mine = id ? layers.get(id) : undefined;
      if (!origin || !id) {
        if (origin)
          changes.push({
            key: `layer:${origin.node}`,
            name: theirs.name,
            kind: 'layer',
            what: 'added',
            aspects: [],
          });
        add(theirs, parent);
      } else if (!mine) {
        const back =
          touched(theirs) &&
          decide(
            {
              key: `layer:${id}`,
              name: theirs.name,
              kind: 'layer',
              what: 'restored',
              aspects: [],
            },
            ['keep', 'replace'],
          ) === 'replace';
        if (!back) {
          forget(theirs);
          continue;
        }
        add(theirs, parent, id);
      } else {
        const was = last[id];
        const now = hashes.get(id)!;
        const group = above?.type === 'group' ? above : undefined;
        const target = hashLayer(
          remask(theirs, (source) => {
            const from = incoming.origins.get(source);
            return (from && byNode.get(from.node)) ?? source;
          }),
          locale,
          group && { ...group, id: parent },
        );
        const alike = mine.type === theirs.type;
        const differs = alike ? changedAspects(now, target) : ASPECTS;
        const theirsChanged = changedAspects(was.remote, origin.remote);
        // The mask or fill of a frame has the hash of the whole frame, so look
        // at what is really different.
        const wanted = theirsChanged.filter(
          (aspect) => DECIDED.includes(aspect) && differs.includes(aspect),
        );
        // One kind of layer became another, such as a frame without layers.
        const turned =
          !alike &&
          (theirs.type === 'group' || mine.type === 'group') &&
          has(theirsChanged, 'order');
        if (turned && !wanted.includes('content')) wanted.push('content');
        const changed = changedAspects(was.local, now).filter((aspect) =>
          DECIDED.includes(aspect),
        );
        let taken = wanted;
        if (wanted.length) {
          const change = {
            key: `layer:${id}`,
            name: mine.name,
            kind: 'layer' as const,
            what: 'changed' as const,
            aspects: wanted,
          };
          const clash =
            wanted.some((aspect) => changed.includes(aspect)) ||
            (!alike && has(wanted, 'content') && changed.length > 0);
          if (clash) {
            const choice = decide(change, ['keep', 'replace', 'duplicate']);
            if (choice !== 'replace')
              taken =
                !alike && has(wanted, 'content')
                  ? []
                  : wanted.filter((aspect) => !changed.includes(aspect));
            if (choice === 'duplicate') {
              const copy = cloneLayerWithNewIds(theirs);
              copy.name = `${theirs.name} (Figma)`;
              const list = inside.get(parentOf.get(id)!)!;
              layers.set(copy.id, copy);
              parentOf.set(copy.id, parentOf.get(id)!);
              list.splice(list.indexOf(id) + 1, 0, copy.id);
            }
          } else changes.push(change);
        }
        // Text that sizes itself gets a new box with its new words.
        if (
          mine.type === 'text' &&
          has(taken, 'content', 'look') &&
          !has(changed, 'place') &&
          !has(taken, 'place')
        )
          taken = [...taken, 'place'];
        let next = mine;
        if (has(taken, 'content')) next = takeContent(next, theirs, locale);
        if (has(taken, 'look')) next = takeLook(next, theirs);
        if (has(taken, 'place')) {
          next = takePlace(next, theirs, origin.pad);
          if (parentOf.get(id) !== parent) move(id, parent);
          placed.add(id);
        }
        if (next !== mine) {
          layers.set(id, next);
          if (next.type !== 'group' || next.component) {
            for (const child of [...(inside.get(id) ?? [])]) drop(child);
            inside.delete(id);
          } else if (!inside.has(id)) inside.set(id, []);
        }
        final.set(theirs.id, id);
        entries.set(id, { node: origin.node, remote: origin.remote });
        kept.set(id, {
          local: was.local,
          aspects: changed.filter((aspect) => !taken.includes(aspect)),
        });
        if (
          origin.loose &&
          theirs.type === 'group' &&
          next.type === 'group' &&
          !changed.includes('place')
        )
          loosened.push({ id, theirs, mine: next });
      }
      if (
        theirs.type === 'group' &&
        !theirs.component &&
        inside.has(final.get(theirs.id) ?? '')
      )
        visit(theirs.children, theirs);
    }
  };
  const loosened: { id: string; theirs: GroupLayer; mine: GroupLayer }[] = [];
  visit(incoming.layers, null);

  // Figma's groups have no box of their own. When it moves, layers that stay
  // where they are get new positions in it.
  for (const { id, theirs, mine } of loosened) {
    const [dx, dy] = [mine.x - theirs.x, mine.y - theirs.y];
    const { x, y, w, h } = theirs;
    layers.set(id, { ...layers.get(id)!, x, y, w, h } as CalqoLayer);
    if (dx || dy)
      for (const child of inside.get(id) ?? [])
        if (!placed.has(child)) {
          const layer = layers.get(child)!;
          layers.set(child, { ...layer, x: layer.x + dx, y: layer.y + dy });
        }
  }

  // Deleted in Figma, inner layers first.
  const missing = [...parentOf.keys()].filter(
    (id) => layers.has(id) && last[id] && !nodes.has(last[id].node),
  );
  for (const id of missing.reverse()) {
    const layer = layers.get(id);
    if (!layer || entries.has(id)) continue;
    const change = {
      key: `layer:${id}`,
      name: layer.name,
      kind: 'layer' as const,
      what: 'removed' as const,
      aspects: [],
    };
    const edited = changedAspects(last[id].local, hashes.get(id)!).some((a) =>
      DECIDED.includes(a),
    );
    if (edited || inside.get(id)?.length) {
      if (decide(change, ['keep', 'replace']) === 'replace') drop(id);
    } else {
      changes.push(change);
      drop(id);
    }
  }

  // Order: what Figma moved, unless Calqo moved it too.
  const order = new Map(Object.keys(last).map((id, i) => [id, i]));
  const arrange = (list: CalqoLayer[], above: string) => {
    const now = inside.get(above);
    if (!now) return;
    const wanted = list
      .map((layer) => final.get(layer.id) ?? '')
      .filter((id) => now.includes(id));
    const before = (orderBefore.get(above) ?? []).filter((id) => order.has(id));
    const untouched = before.every(
      (id, i) => !i || order.get(before[i - 1])! < order.get(id)!,
    );
    const was = last[above]?.remote ?? '';
    const isNew = !was || fresh.has(above);
    const origin = entries.get(above)?.remote ?? '';
    const reorder =
      isNew ||
      (untouched && has(changedAspects(was, origin), 'order')) ||
      (above === BOARD && untouched && !entries.has(BOARD));
    let result = now.slice();
    if (reorder) {
      // Layers that only Calqo has stay after the one they followed.
      const others = new Map<string, string[]>();
      let previous = '';
      for (const id of now)
        if (wanted.includes(id)) previous = id;
        else others.set(previous, [...(others.get(previous) ?? []), id]);
      result = [
        ...(others.get('') ?? []),
        ...wanted.flatMap((id) => [id, ...(others.get(id) ?? [])]),
      ];
    } else
      wanted.forEach((id, i) => {
        if (orderBefore.get(above)?.includes(id)) return;
        result.splice(result.indexOf(id), 1);
        const previous = wanted[i - 1];
        const next = wanted
          .slice(i + 1)
          .find((other) => orderBefore.get(above)?.includes(other));
        const at = previous
          ? result.indexOf(previous) + 1
          : next
            ? result.indexOf(next)
            : result.length;
        result.splice(at, 0, id);
      });
    inside.set(above, result);
    for (const layer of list)
      if (layer.type === 'group' && !layer.component) {
        const id = final.get(layer.id);
        if (id) arrange(layer.children, id);
      }
  };
  arrange(incoming.layers, BOARD);

  const build = (id: string): CalqoLayer => {
    const layer = layers.get(id)!;
    const children = inside.get(id);
    const whole =
      layer.type === 'group' && children
        ? { ...layer, children: children.map(build) }
        : layer;
    return remask(whole, (source) => final.get(source) ?? source);
  };
  const result = inside.get(BOARD)!.map(build);
  const next: CalqoArtboard = {
    ...board,
    width,
    height,
    background,
    layers: result,
  };
  if (backgroundVariable) next.backgroundVariable = backgroundVariable;
  else delete next.backgroundVariable;
  if (width !== board.width || height !== board.height) next.preset = 'custom';

  const after = hashLayers(result, locale);
  after.set(BOARD, hashBoard(next));
  const record: BoardTransfer['layers'] = {};
  for (const id of [BOARD, ...flattenLayers(result).map((l) => l.id)]) {
    const entry = entries.get(id);
    const now = after.get(id);
    if (!entry || !now) continue;
    const { local, aspects } = kept.get(id)!;
    record[id] = {
      ...entry,
      local: aspects.length
        ? mixHashes(now, local, (aspect) => aspects.includes(aspect))
        : now,
    };
  }
  for (const [id, entry] of gone) if (!record[id]) record[id] = entry;
  return { ...next, transfer: transferOf(incoming, locale, record) };
}

/** The layer with its mask looked up by another ID. */
function remask(
  layer: CalqoLayer,
  find: (source: string) => string,
): CalqoLayer {
  const mask = layer.layerMask;
  if (mask?.kind !== 'clip') return layer;
  const sourceId = find(mask.sourceId);
  return sourceId === mask.sourceId
    ? layer
    : ({ ...layer, layerMask: { ...mask, sourceId } } as CalqoLayer);
}

// --- What the app calls ------------------------------------------------------

/** Artboard of the project that a frame from Figma belongs to. */
export function boardFor(
  project: CalqoProject,
  frame: { source: string; link?: FigmaBoard['link'] },
): CalqoArtboard | undefined {
  return (
    project.artboards.find((b) => b.transfer?.source === frame.source) ??
    (frame.link?.project === project.id
      ? project.artboards.find((b) => b.id === frame.link!.board)
      : undefined)
  );
}

/** Update artboards with what changed in Figma. */
export function updateFromFigma(
  project: CalqoProject,
  design: FigmaDesign,
  locale: string,
  choices: Choices,
): Reconciled {
  const next = structuredClone(project);
  const theirs = structuredClone(design);
  const { changes } = new Shared(next, theirs, locale, choices, true);
  for (const incoming of theirs.boards) {
    const at = next.artboards.findIndex(
      (board) => board.id === boardFor(next, incoming)?.id,
    );
    if (at >= 0)
      next.artboards[at] = mergeBoard(
        next.artboards[at],
        incoming,
        locale,
        choices,
        changes,
      );
  }
  return { project: next, changes };
}

/** Add the variables, styles and components of a design to a project, and give
 * back its frames as artboards that remember where they came from. */
export function addFromFigma(
  project: CalqoProject,
  design: FigmaDesign,
  locale: string,
  makeId: () => string,
): { project: CalqoProject; boards: CalqoArtboard[] } {
  const next = structuredClone(project);
  const theirs = structuredClone(design);
  new Shared(next, theirs, locale, new Map(), false);
  return {
    project: next,
    boards: theirs.boards.map((incoming) => {
      const { name, width, height, background, backgroundVariable, layers } =
        incoming;
      const board: CalqoArtboard = {
        id: makeId(),
        name: name.slice(0, 200),
        preset: 'custom',
        width,
        height,
        background,
        ...(backgroundVariable ? { backgroundVariable } : {}),
        layers,
      };
      return {
        ...board,
        transfer: transferOf(
          incoming,
          locale,
          recordOf(board, incoming.origins, locale),
        ),
      };
    }),
  };
}
