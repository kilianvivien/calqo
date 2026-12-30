import { afterEach, describe, expect, it, vi } from 'vitest';

// fake-indexeddb does not round-trip Blob content in jsdom, so the asset store
// is an in-memory map; the library table stays on the real Dexie adapter.
const memoryAssets = vi.hoisted(() => {
  const blobs = new Map<string, { blob: Blob; meta: Record<string, unknown> }>();
  let seq = 0;
  return {
    blobs,
    adapter: {
      async saveAsset(
        _projectId: string,
        blob: Blob,
        meta: { name: string; mimeType: string; kind: 'raster' | 'svg'; width?: number; height?: number },
      ) {
        seq += 1;
        const id = `asset-mem-${seq}`;
        blobs.set(id, { blob, meta });
        return {
          id,
          kind: meta.kind,
          name: meta.name,
          mimeType: meta.mimeType,
          width: meta.width,
          height: meta.height,
          storageKey: id,
          createdAt: '2026-12-21T00:00:00.000Z',
        };
      },
      async getAssetBlob(id: string) {
        const blob = blobs.get(id)?.blob;
        if (!blob) return null;
        // Node 22 fetch can return a Node Blob. Like a browser storage read,
        // return the bytes in the same realm as jsdom's FileReader.
        return new window.Blob([await blob.arrayBuffer()], { type: blob.type });
      },
      async getAssetMeta(id: string) {
        return (blobs.get(id)?.meta as never) ?? null;
      },
      async deleteAsset(id: string) {
        blobs.delete(id);
      },
      async restoreAsset(_projectId: string, ref: { id: string }, blob: Blob) {
        blobs.set(ref.id, { blob, meta: ref as never });
      },
    },
  };
});

vi.mock('@/lib/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/adapters')>();
  return { ...actual, assetStorage: memoryAssets.adapter };
});

// Thumbnails need a real canvas; the library works without them.
vi.mock('@/editor/export/rasterExport', () => ({
  exportArtboardRaster: () => Promise.reject(new Error('No canvas in tests.')),
}));

import {
  createDefaultProject,
  textLayerSchema,
  type CalqoLayer,
  type CalqoProject,
  type GroupLayer,
  type ShapeLayer,
  type SvgLayer,
  type TextLayer,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { historyStore } from '@/lib/state/historyStore';
import { selectionStore } from '@/lib/state/selectionStore';
import {
  editProject,
  setActiveContentLocale,
  setLayerPropertyKeyframe,
  undoProject,
  updateLayerInActiveArtboard,
  updateTextForLocale,
} from '@/editor/commands/projectCommands';
import {
  addVariable,
  bindLayerVariable,
  createComponent,
  deleteComponent,
  detachComponentInstance,
  insertComponentInstance,
  makeMainInstance,
  resetComponentOverrides,
  setComponentPartFixed,
  updateVariables,
} from '@/editor/commands/componentCommands';
import {
  collectInstances,
  instanceScale,
  isInstance,
  type ComponentInstanceLayer,
} from '@/editor/components/components';
import {
  brandChanges,
  variableUses,
  withVariableChanges,
} from '@/editor/brand/variables';
import { resizeCopy } from '@/editor/resize/magicResize';
import { flattenLayers } from '@/editor/utils/layers';
import { listLibraryItems } from '@/editor/library/libraryService';
import {
  acceptLibraryUpdate,
  deleteLibraryItem,
  insertLibraryComponent,
  pendingLibraryUpdates,
  saveComponentToLibrary,
} from '@/editor/library/libraryService';
import { buildCalqoFile, restoreEnvelope } from '@/editor/export/calqoFile';
import { collectAssetUsage } from '@/editor/assets/missingAssets';

const base = { rotation: 0, opacity: 1, visible: true, locked: false };

function text(id: string, value: Record<string, string>, extra: Partial<TextLayer> = {}): TextLayer {
  return textLayerSchema.parse({
    id,
    name: id,
    type: 'text',
    x: 0,
    y: 0,
    w: 300,
    h: 40,
    text: value,
    style: { fontSize: 20, lineHeight: 1.5 },
    ...extra,
  });
}

/** A branded footer: a logo, a call to action and a background. */
function footer(logoAssetId: string): GroupLayer {
  return {
    ...base,
    id: 'footer',
    name: 'Footer',
    type: 'group',
    x: 40,
    y: 900,
    w: 600,
    h: 100,
    children: [
      {
        ...base,
        id: 'bg',
        name: 'Background',
        type: 'shape',
        shape: 'rect',
        x: 0,
        y: 0,
        w: 600,
        h: 100,
        fill: { type: 'solid', color: '#112233' },
      } as ShapeLayer,
      { ...base, id: 'logo', name: 'Logo', type: 'svg', assetId: logoAssetId, x: 20, y: 20, w: 60, h: 60 } as SvgLayer,
      text('cta', { en: 'Shop now', fr: 'Acheter' }, { x: 300, y: 30 }),
    ],
  };
}

const svgBlob = (label: string) =>
  new Blob([`<svg xmlns="http://www.w3.org/2000/svg"><text>${label}</text></svg>`], {
    type: 'image/svg+xml',
  });

async function open(layers: CalqoLayer[] = []): Promise<CalqoProject> {
  const project = createDefaultProject();
  project.contentLocales = ['en', 'fr'];
  project.activeContentLocale = 'en';
  const logo = await memoryAssets.adapter.saveAsset(project.id, svgBlob('logo v1'), {
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    kind: 'svg',
    width: 60,
    height: 60,
  });
  project.assets.push(logo);
  project.artboards[0].layers = layers.length ? layers : [footer(logo.id)];
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  return project;
}

const current = (id: string) => projectStore.getState().projects[id];
const instances = (id: string) => collectInstances(current(id).artboards[0].layers);
const part = (instance: GroupLayer, key: string) =>
  flattenLayers(instance.children).find((layer) => layer.componentKey === key) as CalqoLayer;

afterEach(async () => {
  vi.useRealTimers();
  projectStore.setState({ projects: {}, saveState: {} });
  historyStore.setState({ histories: {} });
  selectionStore.setState({ activeArtboardId: null, selectedLayerIds: [], hoveredLayerId: null });
  for (const item of await listLibraryItems()) await deleteLibraryItem(item.id);
});

describe('components', () => {
  it('turns a group into a component whose main drives every instance', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id, 'Footer')!;
    expect(current(project.id).components?.[0]).toMatchObject({ id, name: 'Footer', w: 600, h: 100 });
    const [main] = instances(project.id);
    expect(main.component).toMatchObject({ id, main: true });
    expect(part(main, 'cta').id).toBe('cta');

    const copyId = insertComponentInstance(project.id, id)!;
    const copy = () => instances(project.id).find((layer) => layer.id === copyId)!;
    expect((part(copy(), 'cta') as TextLayer).text).toEqual({ en: 'Shop now', fr: 'Acheter' });
    expect(part(copy(), 'cta').id).not.toBe('cta');

    // Localize the copy, then change the main's English copy.
    updateTextForLocale(project.id, part(copy(), 'cta').id, 'fr', 'Commander');
    expect(copy().component.overrides).toEqual({ cta: { text: { fr: 'Commander' } } });
    updateTextForLocale(project.id, 'cta', 'en', 'Order today');
    expect((part(copy(), 'cta') as TextLayer).text).toEqual({ en: 'Order today', fr: 'Commander' });
    expect(current(project.id).components?.[0].children.find((c) => c.id === 'cta')).toMatchObject({
      text: { en: 'Order today', fr: 'Acheter' },
    });

    // One undo per edit.
    undoProject(project.id);
    expect((part(copy(), 'cta') as TextLayer).text.en).toBe('Shop now');
  });

  it('plays the animation of the main in every copy', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id, 'Footer')!;
    const copyId = insertComponentInstance(project.id, id)!;
    const copy = () => instances(project.id).find((layer) => layer.id === copyId)!;
    expect(
      setLayerPropertyKeyframe(project.id, 'bg', 'color', 1000, '#00ff00').ok,
    ).toBe(true);
    expect(part(copy(), 'bg').animation?.paint?.[0]).toMatchObject({ prop: 'color' });
    expect(part(copy(), 'bg').animation).toEqual(
      part(instances(project.id).find((l) => l.id !== copyId)!, 'bg').animation,
    );

    // A part of a copy follows the main, so its own animation does not stay.
    setLayerPropertyKeyframe(project.id, part(copy(), 'cta').id, 'blur', 1000, 9);
    expect(part(copy(), 'cta').animation).toBeUndefined();
  });

  it('keeps structure, protects fixed parts and resets or detaches instances', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id)!;
    const copyId = insertComponentInstance(project.id, id)!;
    const copy = () => instances(project.id).find((layer) => layer.id === copyId)!;

    // Moving a part is not an override: it snaps back.
    updateLayerInActiveArtboard(project.id, part(copy(), 'logo').id, { x: 300 });
    expect(part(copy(), 'logo').x).toBe(20);
    // Colours and visibility are.
    updateLayerInActiveArtboard(project.id, part(copy(), 'bg').id, {
      fill: { type: 'solid', color: '#FF0000' },
    } as never);
    updateLayerInActiveArtboard(project.id, part(copy(), 'logo').id, { visible: false });
    expect(copy().component.overrides).toEqual({
      bg: { fill: '#FF0000' },
      logo: { visible: false },
    });

    setComponentPartFixed(project.id, id, 'logo', true);
    expect(part(copy(), 'logo').visible).toBe(true);
    expect(copy().component.overrides).toEqual({ bg: { fill: '#FF0000' } });
    updateLayerInActiveArtboard(project.id, part(copy(), 'logo').id, { visible: false });
    expect(part(copy(), 'logo').visible).toBe(true);

    resetComponentOverrides(project.id, copyId);
    expect(((part(copy(), 'bg') as ShapeLayer).fill as { color: string }).color).toBe('#112233');

    detachComponentInstance(project.id, copyId);
    const detached = current(project.id).artboards[0].layers.find((l) => l.id === copyId)!;
    expect(isInstance(detached)).toBe(false);
    expect(flattenLayers((detached as GroupLayer).children).some((l) => l.componentKey)).toBe(false);
  });

  it('keeps a resized instance scaled through component updates', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id)!;
    const copyId = insertComponentInstance(project.id, id)!;
    const copy = () => instances(project.id).find((layer) => layer.id === copyId)!;
    updateLayerInActiveArtboard(project.id, copyId, { w: 300, h: 50, groupScale: { sx: 0.5, sy: 0.5 } });
    expect(copy().component.scale).toEqual({ x: 0.5, y: 0.5 });
    expect(part(copy(), 'cta').x).toBe(150);
    updateTextForLocale(project.id, 'cta', 'en', 'Buy');
    expect(copy().w).toBe(300);
    expect((part(copy(), 'cta') as TextLayer).style.fontSize).toBe(10);
    expect((part(copy(), 'cta') as TextLayer).text.en).toBe('Buy');
  });

  it('keeps one main when an artboard is resized into a copy', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    createComponent(project.id);
    const board = current(project.id).artboards[0];
    const story = resizeCopy(board, { id: 'story', name: 'Story', width: 1080, height: 1920 } as never, ['en']);
    const copy = collectInstances(story.layers)[0];
    expect(copy.component.main).toBeUndefined();
    expect(instanceScale(copy).x).toBeGreaterThan(0);
  });

  it('switches the main and deletes a component without losing content', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id)!;
    const copyId = insertComponentInstance(project.id, id)!;
    makeMainInstance(project.id, copyId);
    const [first, second] = instances(project.id);
    expect(first.component.main).toBeUndefined();
    expect(second.component.main).toBe(true);
    deleteComponent(project.id, id);
    expect(instances(project.id)).toHaveLength(0);
    expect(current(project.id).components).toBeUndefined();
    expect(current(project.id).artboards[0].layers).toHaveLength(2);
  });
});

describe('variables', () => {
  it('binds layers, previews and applies a change in one undo step', async () => {
    const project = await open();
    const primary = addVariable(project.id, 'color', 'Primary', '#112233')!;
    bindLayerVariable(project.id, 'bg', 'fill', primary);
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id)!;
    insertComponentInstance(project.id, id);
    // Component parts count once, however many instances show them.
    expect(variableUses(current(project.id), primary)).toMatchObject([{ componentName: 'Footer' }]);

    const preview = withVariableChanges(current(project.id), [
      { kind: 'color', id: primary, value: '#00AA00' },
    ]);
    expect(current(project.id).variables?.colors[0].value).toBe('#112233');
    expect(collectInstances(preview.artboards[0].layers).every((i) =>
      ((part(i, 'bg') as ShapeLayer).fill as { color: string }).color === '#00AA00',
    )).toBe(true);

    updateVariables(project.id, [{ kind: 'color', id: primary, value: '#00AA00' }]);
    for (const instance of instances(project.id))
      expect(((part(instance, 'bg') as ShapeLayer).fill as { color: string }).color).toBe('#00AA00');
    undoProject(project.id);
    for (const instance of instances(project.id))
      expect(((part(instance, 'bg') as ShapeLayer).fill as { color: string }).color).toBe('#112233');
  });

  it('drops a link when the value is set by hand and scales bound spacing', async () => {
    const project = await open([
      { ...base, id: 's', name: 's', type: 'shape', shape: 'rect', x: 0, y: 0, w: 10, h: 10, fill: { type: 'solid', color: '#000000' } } as ShapeLayer,
      {
        ...base,
        id: 'g',
        name: 'g',
        type: 'group',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        layout: { direction: 'vertical', gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: 'start', width: 'fixed', height: 'fixed' },
        children: [],
      } as GroupLayer,
    ]);
    const ink = addVariable(project.id, 'color', 'Ink', '#000000')!;
    const gap = addVariable(project.id, 'spacing', 'Gap', 10)!;
    bindLayerVariable(project.id, 's', 'fill', ink);
    bindLayerVariable(project.id, 'g', 'gap', gap);
    updateLayerInActiveArtboard(project.id, 's', { fill: { type: 'solid', color: '#FF0000' } } as never);
    const layers = () => current(project.id).artboards[0].layers;
    expect(layers()[0].variables).toBeUndefined();
    // A resized copy's gap moves by the same ratio.
    projectStore.getState().patchProject(project.id, (draft) => {
      (draft.artboards[0].layers[1] as GroupLayer).layout!.gap = 20;
    });
    updateVariables(project.id, [{ kind: 'spacing', id: gap, value: 15 }]);
    expect((layers()[1] as GroupLayer).layout?.gap).toBe(30);
  });

  it('matches brand variables by name', async () => {
    const project = await open();
    addVariable(project.id, 'color', 'Primary', '#112233');
    const changes = brandChanges(current(project.id), {
      colors: [
        { name: 'primary', value: '#445566' },
        { name: 'Accent', value: '#FF9900' },
      ],
      spacing: [{ name: 'Gutter', value: 24 }],
    });
    expect(changes.map((c) => [c.kind, c.name, Boolean(c.id)])).toEqual([
      ['color', 'primary', true],
      ['color', 'Accent', false],
      ['spacing', 'Gutter', false],
    ]);
  });
});

describe('library', () => {
  it('shares a footer across projects with opt-in updates that keep localized copy', async () => {
    const origin = await open();
    selectionStore.getState().setSelection(['footer']);
    const componentId = createComponent(origin.id, 'Footer')!;
    const saved = (await saveComponentToLibrary(origin.id, componentId))!;
    expect(saved.version).toBe(1);
    expect(saved.assets).toHaveLength(1);

    // Two other projects insert the footer and localize the call to action.
    const consumers: string[] = [];
    for (let i = 0; i < 2; i++) {
      const project = createDefaultProject();
      project.contentLocales = ['en', 'fr'];
      projectStore.getState().upsertProject(project);
      selectionStore.getState().setActiveArtboard(project.artboards[0].id);
      const instanceId = (await insertLibraryComponent(project.id, saved.id))!;
      const instance = collectInstances(current(project.id).artboards[0].layers)[0];
      expect(instance.id).toBe(instanceId);
      updateTextForLocale(project.id, part(instance, 'cta').id, 'fr', 'Réservez');
      consumers.push(project.id);
    }
    const logoOf = (projectId: string) =>
      (part(collectInstances(current(projectId).artboards[0].layers)[0], 'logo') as SvgLayer).assetId;
    const before = consumers.map(logoOf);
    expect(before[0]).not.toBe(before[1]);
    expect(current(consumers[0]).assets.map((a) => a.id)).toContain(before[0]);

    // The origin swaps its logo and publishes version 2.
    selectionStore.getState().setActiveArtboard(origin.artboards[0].id);
    const v2 = await memoryAssets.adapter.saveAsset(origin.id, svgBlob('logo v2'), {
      name: 'logo-v2.svg',
      mimeType: 'image/svg+xml',
      kind: 'svg',
    });
    projectStore.getState().patchProject(origin.id, (draft) => {
      draft.assets.push(v2);
    });
    editProject(origin.id, (draft) => {
      const logo = flattenLayers(draft.artboards[0].layers as CalqoLayer[]).find((l) => l.id === 'logo');
      if (logo?.type === 'svg') logo.assetId = v2.id;
    });
    expect(current(origin.id).components?.[0].children.find((c) => c.id === 'logo')).toMatchObject({
      assetId: v2.id,
    });
    expect((await saveComponentToLibrary(origin.id, componentId))!.version).toBe(2);

    // Only the project that accepts the update changes.
    const items = await listLibraryItems();
    expect(pendingLibraryUpdates(current(consumers[0]), items)).toMatchObject([
      { from: 1, to: 2, instances: 1, overrides: 1 },
    ]);
    selectionStore.getState().setActiveArtboard(current(consumers[0]).artboards[0].id);
    const consumerDef = current(consumers[0]).components![0].id;
    expect(await acceptLibraryUpdate(consumers[0], consumerDef)).toBe(true);
    expect(pendingLibraryUpdates(current(consumers[0]), items)).toEqual([]);
    const updated = logoOf(consumers[0]);
    expect(updated).not.toBe(before[0]);
    expect(await memoryAssets.blobs.get(updated)?.blob.text()).toContain('logo v2');
    const cta = part(collectInstances(current(consumers[0]).artboards[0].layers)[0], 'cta') as TextLayer;
    expect(cta.text).toEqual({ en: 'Shop now', fr: 'Réservez' });
    expect(logoOf(consumers[1])).toBe(before[1]);
    expect(pendingLibraryUpdates(current(consumers[1]), items)).toHaveLength(1);

    // The exported project opens on its own, with fresh asset ids throughout.
    const envelope = await buildCalqoFile(current(consumers[0]));
    const restored = await restoreEnvelope(envelope.project, envelope);
    const usage = [...collectAssetUsage(restored).keys()];
    expect(usage.every((id) => restored.assets.some((a) => a.id === id))).toBe(true);
    expect(usage).not.toContain(updated);
    const instance = collectInstances(restored.artboards[0].layers)[0] as ComponentInstanceLayer;
    const restoredLogo = part(instance, 'logo') as SvgLayer;
    const restoredBlob = await memoryAssets.adapter.getAssetBlob(restoredLogo.assetId);
    expect(restoredBlob?.type).toBe('image/svg+xml');
    expect(await restoredBlob?.text()).toContain('logo v2');
    expect((part(instance, 'cta') as TextLayer).text.fr).toBe('Réservez');
    expect(restored.components?.[0].source).toEqual({ libraryId: saved.id, version: 2 });
  });

  it('reflows a localized instance for the active locale', async () => {
    const project = await open();
    selectionStore.getState().setSelection(['footer']);
    const id = createComponent(project.id)!;
    insertComponentInstance(project.id, id);
    setActiveContentLocale(project.id, 'fr');
    expect(instances(project.id)).toHaveLength(2);
  });
});
