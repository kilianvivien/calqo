import {
  assetStorage,
  library,
  type LibraryAsset,
  type LibraryItemRecord,
} from '@/lib/adapters';
import type { CalqoArtboard, CalqoAssetRef, CalqoProject, ComponentDefinition } from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { rewriteAssetIdsInPlace } from '@/editor/assets/assetRemap';
import { downscaleImageBlob } from '@/editor/assets/assetHealth';
import { dataUrlToBlob } from '@/editor/export/calqoFile';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import { createInstance, findComponent, instancesOf } from '@/editor/components/components';
import { createAssetLayer, editProject } from '@/editor/commands/projectCommands';

/** The local cross-project library (1.2).
 *
 * A component saved to the library carries its own asset bytes. Inserting it
 * copies the component and its assets into the project, which links back by
 * library id and version. Saving again bumps the version; each project sees
 * the update and applies it only when asked, keeping its instances'
 * overrides. A project never depends on the library to open. */

const THUMBNAIL_EDGE = 240;
const THUMBNAIL_TIMEOUT_MS = 8000;

export function listLibraryItems(): Promise<LibraryItemRecord[]> {
  return library.listItems();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read asset blob.'));
    reader.readAsDataURL(blob);
  });
}

/** Asset ids a component refers to. */
export function componentAssetIds(def: ComponentDefinition): string[] {
  const ids = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object')
      for (const [key, entry] of Object.entries(value)) {
        if ((key === 'assetId' || key === 'storageKey') && typeof entry === 'string') ids.add(entry);
        else walk(entry);
      }
  };
  walk(def.children);
  return [...ids];
}

async function packAssets(project: CalqoProject, ids: string[]): Promise<LibraryAsset[]> {
  const out: LibraryAsset[] = [];
  for (const id of ids) {
    const blob = await assetStorage.getAssetBlob(id);
    if (!blob) continue;
    const ref = project.assets.find((asset) => asset.id === id);
    const meta = ref ?? (await assetStorage.getAssetMeta(id));
    if (!meta) continue;
    out.push({
      id,
      name: meta.name,
      mimeType: meta.mimeType,
      kind: meta.kind,
      width: meta.width,
      height: meta.height,
      dataUrl: await blobToDataUrl(blob),
    });
  }
  return out;
}

async function renderThumbnail(def: ComponentDefinition, locale: string): Promise<string | undefined> {
  try {
    const board: CalqoArtboard = {
      id: 'library-thumbnail',
      name: def.name,
      preset: 'custom',
      width: Math.max(1, Math.round(def.w)),
      height: Math.max(1, Math.round(def.h)),
      background: { type: 'solid', color: '#FFFFFF' },
      layers: [createInstance(def, { x: 0, y: 0 })],
    };
    // A thumbnail is a nicety: never let a stuck image load block a save.
    const png = await Promise.race([
      exportArtboardRaster({
        artboard: board,
        locale,
        format: 'png',
        pixelRatio: 1,
        transparent: true,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Thumbnail timed out.')), THUMBNAIL_TIMEOUT_MS),
      ),
    ]);
    const small = await downscaleImageBlob(png, THUMBNAIL_EDGE, 'image/png');
    return await blobToDataUrl(small.blob);
  } catch {
    return undefined;
  }
}

/** Save a project component to the library, or publish a new version of the
 * library item it came from. Returns the library record. */
export async function saveComponentToLibrary(
  projectId: string,
  componentId: string,
): Promise<LibraryItemRecord | null> {
  const project = projectStore.getState().projects[projectId];
  const def = project && findComponent(project, componentId);
  if (!project || !def) return null;
  const existing = def.source ? await library.getItem(def.source.libraryId) : null;
  const now = new Date().toISOString();
  const content = structuredClone(def);
  delete content.source;
  const record: LibraryItemRecord = {
    id: existing?.id ?? createId('lib'),
    kind: 'component',
    name: def.name,
    version: (existing?.version ?? 0) + 1,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    thumbnail: await renderThumbnail(def, project.activeContentLocale),
    component: content,
    assets: await packAssets(project, componentAssetIds(def)),
  };
  await library.saveItem(record);
  // Library bookkeeping, not a design change: no undo step.
  editProject(projectId, (draft) => {
    const target = draft.components?.find((entry) => entry.id === componentId);
    if (target) target.source = { libraryId: record.id, version: record.version };
  });
  return record;
}

/** Copy a library item's assets into a project under fresh ids. */
async function unpackAssets(
  projectId: string,
  assets: LibraryAsset[],
): Promise<{ refs: CalqoAssetRef[]; idMap: Map<string, string> }> {
  const refs: CalqoAssetRef[] = [];
  const idMap = new Map<string, string>();
  try {
    for (const asset of assets) {
      const blob = await dataUrlToBlob(asset.dataUrl);
      const ref = await assetStorage.saveAsset(projectId, blob, {
        name: asset.name,
        mimeType: asset.mimeType,
        kind: asset.kind,
        width: asset.width,
        height: asset.height,
      });
      refs.push(ref);
      idMap.set(asset.id, ref.id);
    }
  } catch (error) {
    await Promise.all(refs.map((ref) => assetStorage.deleteAsset(ref.id).catch(() => undefined)));
    throw error;
  }
  return { refs, idMap };
}

/** The component content of a library item, with assets copied into the
 * project. */
async function componentFromItem(
  projectId: string,
  item: LibraryItemRecord,
): Promise<{ def: ComponentDefinition; refs: CalqoAssetRef[] }> {
  if (!item.component) throw new Error('This library item is not a component.');
  const { refs, idMap } = await unpackAssets(projectId, item.assets);
  const def = structuredClone(item.component);
  rewriteAssetIdsInPlace(def.children, idMap);
  def.source = { libraryId: item.id, version: item.version };
  return { def, refs };
}

/** Insert a library component into the active artboard. The first insert
 * copies the component into the project; later ones reuse that copy. */
export async function insertLibraryComponent(projectId: string, itemId: string): Promise<string | null> {
  const item = await library.getItem(itemId);
  const project = projectStore.getState().projects[projectId];
  if (!item?.component || !project) return null;
  let def = project.components?.find((entry) => entry.source?.libraryId === itemId);
  let refs: CalqoAssetRef[] = [];
  if (!def) {
    const copy = await componentFromItem(projectId, item);
    def = { ...copy.def, id: createId('component') };
    refs = copy.refs;
  }
  const boardId = selectionStore.getState().activeArtboardId ?? project.artboards[0]?.id;
  const board = project.artboards.find((entry) => entry.id === boardId);
  if (!board) return null;
  const instance = createInstance(def, {
    x: Math.round((board.width - def.w) / 2),
    y: Math.round((board.height - def.h) / 2),
  });
  const added = def;
  editProject(
    projectId,
    (draft) => {
      if (!draft.components?.some((entry) => entry.id === added.id)) {
        draft.components ??= [];
        draft.components.push(added);
      }
      for (const ref of refs) if (!draft.assets.some((a) => a.id === ref.id)) draft.assets.push(ref);
      draft.artboards.find((entry) => entry.id === board.id)?.layers.push(instance);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(instance.id);
  return instance.id;
}

export interface LibraryUpdate {
  componentId: string;
  name: string;
  from: number;
  to: number;
  instances: number;
  overrides: number;
  item: LibraryItemRecord;
}

/** Library updates this project has not taken yet. */
export function pendingLibraryUpdates(
  project: CalqoProject,
  items: readonly LibraryItemRecord[],
): LibraryUpdate[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const out: LibraryUpdate[] = [];
  for (const def of project.components ?? []) {
    const item = def.source && byId.get(def.source.libraryId);
    if (!item || !def.source || item.version <= def.source.version) continue;
    const instances = instancesOf(project, def.id);
    out.push({
      componentId: def.id,
      name: def.name,
      from: def.source.version,
      to: item.version,
      instances: instances.length,
      overrides: instances.reduce(
        (sum, ref) => sum + Object.keys(ref.layer.component.overrides ?? {}).length,
        0,
      ),
      item,
    });
  }
  return out;
}

/** Take a library update in this project, in one undo step. Instances keep
 * their overrides (localized text, swapped images) where the part still
 * exists. */
export async function acceptLibraryUpdate(projectId: string, componentId: string): Promise<boolean> {
  const project = projectStore.getState().projects[projectId];
  const current = project && findComponent(project, componentId);
  const item = current?.source && (await library.getItem(current.source.libraryId));
  if (!item?.component || !current) return false;
  const { def, refs } = await componentFromItem(projectId, item);
  editProject(
    projectId,
    (draft) => {
      const index = draft.components?.findIndex((entry) => entry.id === componentId) ?? -1;
      if (index < 0 || !draft.components) return;
      draft.components[index] = { ...def, id: componentId };
      for (const ref of refs) if (!draft.assets.some((a) => a.id === ref.id)) draft.assets.push(ref);
    },
    { undoable: true },
  );
  return true;
}

/** Save an image or SVG asset of a project to the library. */
export async function saveAssetToLibrary(
  projectId: string,
  assetId: string,
  name?: string,
): Promise<LibraryItemRecord | null> {
  const project = projectStore.getState().projects[projectId];
  if (!project) return null;
  const [asset] = await packAssets(project, [assetId]);
  if (!asset) return null;
  const now = new Date().toISOString();
  const record: LibraryItemRecord = {
    id: createId('lib'),
    kind: 'asset',
    name: (name ?? asset.name).trim().slice(0, 64) || asset.name,
    version: 1,
    createdAt: now,
    updatedAt: now,
    thumbnail: asset.mimeType === 'image/svg+xml' ? asset.dataUrl : await thumbnailOf(asset),
    assets: [asset],
  };
  await library.saveItem(record);
  return record;
}

async function thumbnailOf(asset: LibraryAsset): Promise<string | undefined> {
  try {
    const small = await downscaleImageBlob(await dataUrlToBlob(asset.dataUrl), THUMBNAIL_EDGE, 'image/png');
    return await blobToDataUrl(small.blob);
  } catch {
    return undefined;
  }
}

/** Insert a library asset as a new layer in the middle of the artboard. */
export async function insertLibraryAsset(projectId: string, itemId: string): Promise<boolean> {
  const item = await library.getItem(itemId);
  const project = projectStore.getState().projects[projectId];
  if (!item || item.kind !== 'asset' || !project) return false;
  const { refs } = await unpackAssets(projectId, item.assets.slice(0, 1));
  const ref = refs[0];
  if (!ref) return false;
  const boardId = selectionStore.getState().activeArtboardId ?? project.artboards[0]?.id;
  const board = project.artboards.find((entry) => entry.id === boardId);
  if (!board) return false;
  const layer = createAssetLayer(ref, 0, 0);
  const fit = Math.min(1, (board.width * 0.6) / layer.w, (board.height * 0.6) / layer.h);
  layer.w *= fit;
  layer.h *= fit;
  layer.x = Math.round((board.width - layer.w) / 2);
  layer.y = Math.round((board.height - layer.h) / 2);
  editProject(
    projectId,
    (draft) => {
      if (!draft.assets.some((a) => a.id === ref.id)) draft.assets.push(ref);
      draft.artboards.find((entry) => entry.id === board.id)?.layers.push(layer);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(layer.id);
  return true;
}

/** Not reachable from the interface yet. @public */
export async function renameLibraryItem(id: string, name: string): Promise<void> {
  const item = await library.getItem(id);
  const trimmed = name.trim().slice(0, 64);
  if (!item || !trimmed) return;
  await library.saveItem({ ...item, name: trimmed, updatedAt: new Date().toISOString() });
}

export async function deleteLibraryItem(id: string): Promise<void> {
  await library.deleteItem(id);
}
