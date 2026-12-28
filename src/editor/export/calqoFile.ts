import { blobToImage } from '@/editor/images/raster/rasterCodec';
import {
  derivativeRecipes,
  recoverDerivatives,
} from '@/editor/images/raster/recoverDerivatives';
import { timeStage, timeStageSync } from '@/lib/diagnostics/stageTimings';
import { DOCUMENT_LIMITS, FILE_LIMIT_LABEL } from '@/lib/schema/budgets';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { assetStorage, files, storage } from '@/lib/adapters';
import { windowLink } from '@/lib/adapters/window/windowLink';
import i18n from '@/lib/i18n';
import { fileIsElsewhere } from '@/lib/state/projectOwner';
import { useUiStore } from '@/lib/state/uiStore';
import type { CalqoFile } from '@/lib/adapters';
import {
  safeImportProject,
  toV1CompatibleDocument,
  type CalqoProject,
} from '@/lib/schema';
import { noticeIfOversized } from '@/lib/utils/imageAsset';
import { createId } from '@/lib/utils/ids';
import { projectStore } from '@/lib/state/projectStore';
import { restoreAccess, unavailableDocument } from './documentSession';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { desktopFileStore } from '@/lib/state/desktopFileStore';
import { isAbort, withProgress } from '@/lib/state/progressStore';
import { adoptProject } from '@/editor/commands/projectCommands';

/** Reading a file this large blocks the window for a noticeable moment. */
const HEAVY_BYTES = 16 * 1024 * 1024;

/** Filename-safe slug for downloaded `.calqo` files. */
export function slugifyFileName(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'calqo'
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read asset blob.'));
    reader.readAsDataURL(blob);
  });
}

/** Decode base64 in one step where the browser can (Chrome 140, Safari 18.2).
 * Fetching a data URL takes several trips between processes. */
function decodeBase64(dataUrl: string): Blob | null {
  const { fromBase64 } = Uint8Array as unknown as {
    fromBase64?: (text: string) => Uint8Array<ArrayBuffer>;
  };
  const head = /^data:(image\/[a-z+]+);base64,/i.exec(dataUrl.slice(0, 64));
  if (!fromBase64 || !head) return null;
  try {
    const bytes = fromBase64.call(Uint8Array, dataUrl.slice(head[0].length));
    return new Blob([bytes], { type: head[1].toLowerCase() });
  } catch {
    // `fetch` accepts a few more spellings, and reports what is wrong.
    return null;
  }
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  if (
    typeof dataUrl !== 'string' ||
    dataUrl.length > Math.ceil((DOCUMENT_LIMITS.assetBytes * 4) / 3) + 256 ||
    !/^data:image\/(png|jpeg|webp|svg\+xml)(?:;charset=utf-8)?(?:;base64)?,/i.test(
      dataUrl,
    )
  ) {
    throw new Error(
      'Asset must be a bounded, embedded PNG, JPEG, WebP, or SVG.',
    );
  }
  const blob =
    decodeBase64(dataUrl) ?? (await (await fetch(dataUrl)).blob());
  if (blob.size > DOCUMENT_LIMITS.assetBytes)
    throw new Error('Asset exceeds the 32 MB limit.');
  return blob;
}

export async function collectEnvelopeAssets(
  project: Pick<CalqoProject, 'assets'>,
) {
  const assets = await Promise.all(
    project.assets.map(async (ref) => {
      const blob = await assetStorage.getAssetBlob(ref.id);
      return blob
        ? {
            id: ref.id,
            name: ref.name,
            mimeType: ref.mimeType,
            dataUrl: await blobToDataUrl(blob),
          }
        : null;
    }),
  );
  return assets.filter((a): a is NonNullable<typeof a> => a !== null);
}

/** Serialize a project and its assets into a portable `.calqo` envelope. */
export async function buildCalqoFile(
  project: CalqoProject,
): Promise<CalqoFile> {
  return {
    kind: 'calqo.project',
    formatVersion: 1,
    project,
    assets: await collectEnvelopeAssets(project),
  };
}

export async function buildCalqoFileText(
  project: CalqoProject,
): Promise<string> {
  return JSON.stringify(await buildCalqoFile(project), null, 2);
}

/** Serialize a project as a v1-compatible (`schemaVersion: 1`) envelope so it
 * opens in older Calqo builds. Returns `null` when the project carries
 * animation/timing/clip settings a v1 client cannot represent — the caller then
 * offers only the current-format export (§4.4). The envelope `formatVersion`
 * (transport) stays independent of the project `schemaVersion` (document). */
export async function buildV1CompatibleCalqoFileText(
  project: CalqoProject,
): Promise<string | null> {
  const downgraded = toV1CompatibleDocument(project);
  if (!downgraded) return null;
  const envelope = {
    kind: 'calqo.project' as const,
    formatVersion: 1 as const,
    project: downgraded,
    assets: await collectEnvelopeAssets(project),
  };
  return JSON.stringify(envelope, null, 2);
}

function buildFileTextWithProgress(
  project: CalqoProject,
  kind: 'export' | 'save',
): Promise<string> {
  return withProgress(
    kind,
    async (signal) => {
      const text = await buildCalqoFileText(project);
      signal.throwIfAborted();
      return text;
    },
    { cancellable: true },
  );
}

/** Export a project to a downloaded `.calqo` JSON file. Works for an open
 * document or one that only lives in storage (project-manager rows). */
export async function exportProjectFile(projectId: string): Promise<void> {
  const project =
    projectStore.getState().projects[projectId] ??
    (await storage.getProject(projectId));
  if (!project) return;
  let text: string;
  try {
    text = await buildFileTextWithProgress(project, 'export');
  } catch (error) {
    if (isAbort(error)) return;
    throw error;
  }
  const blob = new Blob([text], { type: 'application/json' });
  await files.downloadBlob(blob, `${slugifyFileName(project.name)}.calqo`);
}

type ImportOptions = { sourcePath?: string; preserveId?: boolean };

/** Parse, validate and open a project. Shows progress with Cancel for a file
 * that takes a moment, and rejects with an AbortError when cancelled. */
export function importProjectText(
  text: string,
  options: ImportOptions = {},
): Promise<string> {
  return withProgress(
    'open',
    (signal) => importText(text, options, signal),
    { cancellable: true, heavy: text.length > HEAVY_BYTES },
  );
}

async function importText(
  text: string,
  options: ImportOptions,
  signal: AbortSignal,
): Promise<string> {
  // A character takes at most three bytes, so most files need no exact count.
  if (
    text.length * 3 > DOCUMENT_LIMITS.fileBytes &&
    new Blob([text]).size > DOCUMENT_LIMITS.fileBytes
  )
    throw new Error(`Project file exceeds the ${FILE_LIMIT_LABEL} limit.`);
  let parsed: unknown;
  try {
    parsed = timeStageSync('decode', () => JSON.parse(text));
  } catch {
    throw new Error('File is not valid JSON.');
  }

  const envelope =
    parsed &&
    typeof parsed === 'object' &&
    (parsed as CalqoFile).kind === 'calqo.project'
      ? (parsed as CalqoFile)
      : null;
  const project = await restoreEnvelope(
    envelope ? envelope.project : parsed,
    envelope,
    options.preserveId,
    signal,
  );
  const id = await adoptProject(project);
  if (options.sourcePath) {
    desktopFileStore.getState().linkFile(id, options.sourcePath, 'saved');
  }
  return id;
}

// Shared by files, backups and starters. Every reference gets a fresh ID,
// including absent blobs, before replay can consult local storage.
export async function restoreEnvelope(
  rawProject: unknown,
  envelope: CalqoFile | null,
  preserveId = false,
  signal?: AbortSignal,
  /** Filled with the new id of each asset. */
  newIds = new Map<string, string>(),
): Promise<CalqoProject> {
  if (
    envelope &&
    (envelope.formatVersion !== 1 ||
      !Array.isArray(envelope.assets) ||
      envelope.assets.length > DOCUMENT_LIMITS.assets)
  ) {
    throw new Error('Unsupported or malformed project envelope.');
  }

  const result = timeStageSync('validate', () => safeImportProject(rawProject));
  if (!result.ok) {
    throw new Error(result.issues?.join('; ') ?? result.error);
  }

  const now = new Date().toISOString();
  let project: CalqoProject = {
    ...result.project,
    id: preserveId ? result.project.id : createId('proj'),
    createdAt: preserveId ? result.project.createdAt : now,
    updatedAt: preserveId ? result.project.updatedAt : now,
  };

  // Validate/decode every inline asset before writes, then assign independent
  // ownership. Importing the same file twice must not overwrite another project.
  const recipes = derivativeRecipes(project);
  for (const id of recipes.keys()) {
    if (project.assets.some((ref) => ref.id === id)) continue;
    if (project.assets.length >= DOCUMENT_LIMITS.assets)
      throw Error('Too many project assets.');
    project.assets.push({
      id,
      storageKey: id,
      name: id + '.png',
      kind: 'raster',
      mimeType: 'image/png',
      createdAt: now,
    });
  }
  const prepared: { oldId: string; blob: Blob }[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const asset of envelope?.assets ?? []) {
    signal?.throwIfAborted();
    if (!asset || typeof asset.id !== 'string' || seen.has(asset.id))
      throw new Error('Malformed or duplicate asset entry.');
    seen.add(asset.id);
    const ref = project.assets.find((candidate) => candidate.id === asset.id);
    const isCache =
      recipes.has(asset.id) &&
      ref?.kind === 'raster' &&
      !ref.role &&
      ref.mimeType === 'image/png';
    let blob: Blob;
    try {
      blob = await timeStage('decode', () => dataUrlToBlob(asset.dataUrl));
    } catch (error) {
      // Only a damaged embedded PNG cache may be discarded.
      if (
        isCache &&
        typeof asset.dataUrl === 'string' &&
        asset.dataUrl.startsWith('data:image/png;base64,') &&
        asset.dataUrl.length <=
          Math.ceil((DOCUMENT_LIMITS.assetBytes * 4) / 3) + 32
      )
        continue;
      throw error;
    }
    if (isCache && blob.type === 'image/png') {
      const image = await blobToImage(blob).catch(() => null);
      if (
        !image ||
        (ref.width && ref.width !== image.naturalWidth) ||
        (ref.height && ref.height !== image.naturalHeight)
      )
        continue;
    }
    totalBytes += blob.size;
    if (totalBytes > DOCUMENT_LIMITS.fileBytes)
      throw new Error('Project assets exceed the import budget.');
    if (
      ref &&
      (blob.type !== ref.mimeType ||
        (ref.kind === 'svg') !== (blob.type === 'image/svg+xml'))
    )
      throw new Error('Embedded asset type does not match its manifest.');
    prepared.push({ oldId: asset.id, blob });
  }
  const idMap = new Map(
    [
      ...new Set([
        ...project.assets.map((asset) => asset.id),
        ...collectAssetUsage(project).keys(),
      ]),
    ].map((id) => [id, createId('asset')]),
  );
  for (const [from, to] of idMap) newIds.set(from, to);
  const imported = project;
  project = timeStageSync('convert', () => remapProjectAssetIds(imported, idMap));
  const restored: string[] = [];
  try {
    signal?.throwIfAborted();
    const writes = prepared.flatMap(({ oldId, blob }) => {
      const ref = project.assets.find(
        (candidate) => candidate.id === idMap.get(oldId),
      );
      if (!ref) return [];
      noticeIfOversized(ref.name, ref.kind, ref.width, ref.height);
      restored.push(ref.id);
      return [
        timeStage('persist', () =>
          assetStorage.restoreAsset(project.id, ref, blob),
        ),
      ];
    });
    // Let every write end first, so that a failure can remove them all.
    const failed = (await Promise.allSettled(writes)).find(
      (result) => result.status === 'rejected',
    );
    if (failed) throw failed.reason;
    if (recipes.size)
      await timeStage('convert', () => recoverDerivatives(project, restored, totalBytes));
    signal?.throwIfAborted();
  } catch (error) {
    await Promise.allSettled(
      restored.map((id) => assetStorage.deleteAsset(id)),
    );
    throw error;
  }

  return project;
}

/** Parse, validate, and adopt a `.calqo` (or bare project) file. Assets are
 * restored to storage and the project is opened under a fresh id so an import
 * never clobbers an open document. */
export async function importProjectFile(file: File): Promise<string> {
  if (file.size > DOCUMENT_LIMITS.fileBytes)
    throw new Error(`Project file exceeds the ${FILE_LIMIT_LABEL} limit.`);
  return importProjectText(await file.text());
}

// Serialize Finder, drops and the dialog so a second request sees the tab
// linked by the first, even if the first is still restoring embedded assets.
let pendingOpen = Promise.resolve();

/** Resolves to null when another window has the file, and now shows it. */
export function openNativeProjectPath(path: string): Promise<string | null> {
  const result = pendingOpen.then(async () => {
    const workspace = workspaceStore.getState();
    const links = desktopFileStore.getState().files;
    const existing = workspace.openTabIds.find(
      (id) => links[id]?.path === path,
    );
    if (existing && !(await restoreAccess(path))) {
      // An explicit Finder or dialog open can refer to a replacement.
      // Keep the local tab, but import the new file independently.
      desktopFileStore.getState().clearFile(existing);
      unavailableDocument();
    } else if (existing) {
      desktopFileStore.getState().promote(path);
      workspace.setActiveTab(existing);
      return existing;
    }
    if (!existing && (await fileIsElsewhere(path))) {
      windowLink.send({ type: 'showFile', path });
      return null;
    }
    if (!files.readTextFileFromDisk)
      throw new Error('Native file access unavailable');
    return importProjectText(await files.readTextFileFromDisk(path), {
      sourcePath: path,
    });
  });
  pendingOpen = result.then(
    () => {},
    () => {},
  );
  return result;
}

export async function openNativeProjectFile(): Promise<string | null> {
  const path = await files.chooseProjectPath?.();
  return path ? openNativeProjectPath(path) : null;
}

async function saveNativeProjectFileOnce(
  projectId: string,
  mode: 'save' | 'saveAs' = 'save',
): Promise<string | null> {
  const project = projectStore.getState().projects[projectId];
  if (!project) return null;
  const meta = desktopFileStore.getState().files[projectId];
  const store = desktopFileStore.getState();
  try {
    store.setDiskState(projectId, 'saving');
    const text = await buildFileTextWithProgress(project, 'save');
    if (mode === 'save' && meta?.path && !(await restoreAccess(meta.path))) {
      mode = 'saveAs';
      unavailableDocument();
    }
    if (mode === 'save' && meta?.path && files.writeTextFileToDisk) {
      const { path } = meta;
      const { writeTextFileToDisk } = files;
      await withProgress('save', () => writeTextFileToDisk(path, text));
      store.linkFile(
        projectId,
        meta.path,
        projectStore.getState().projects[projectId] === project
          ? 'saved'
          : 'unsaved',
      );
      return meta.path;
    }
    const path = await files.saveTextFileToDisk?.(text, {
      defaultPath: `${slugifyFileName(project.name)}.calqo`,
      title: 'Save Calqo Project',
      filters: [{ name: 'Calqo Project', extensions: ['calqo'] }],
      mayWrite: async (chosen) => {
        if (!(await fileIsElsewhere(chosen))) return true;
        useUiStore
          .getState()
          .setToast(i18n.t('windows.fileElsewhere', { ns: 'editor' }));
        return false;
      },
    });
    if (path)
      store.linkFile(
        projectId,
        path,
        projectStore.getState().projects[projectId] === project
          ? 'saved'
          : 'unsaved',
      );
    else
      store.setDiskState(
        projectId,
        meta?.path
          ? projectStore.getState().projects[projectId] === project
            ? meta.diskState
            : 'unsaved'
          : 'unlinked',
      );
    return path ?? null;
  } catch (error) {
    if (isAbort(error)) {
      store.setDiskState(projectId, meta?.path ? 'unsaved' : 'unlinked');
      return null;
    }
    console.error('[Calqo] native project save failed', error);
    store.setDiskState(projectId, 'error');
    return null;
  }
}

const nativeSaves = new Map<string, Promise<string | null>>();

export async function waitForNativeSave(id: string): Promise<boolean> {
  const active = nativeSaves.get(id);
  return !active || !!(await active);
}

/** Disk writes and Save As dialogs run sequentially for each document. */
export function saveNativeProjectFile(
  projectId: string,
  mode: 'save' | 'saveAs' = 'save',
): Promise<string | null> {
  const previous = nativeSaves.get(projectId) ?? Promise.resolve(null);
  const task = previous
    .catch(() => null)
    .then(() => saveNativeProjectFileOnce(projectId, mode))
    .finally(() => {
      if (nativeSaves.get(projectId) === task) nativeSaves.delete(projectId);
    });
  nativeSaves.set(projectId, task);
  return task;
}
