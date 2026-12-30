import { platformRuntime } from '@/lib/platform/runtime';
import { files } from '@/lib/adapters';
import i18n from '@/lib/i18n';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useProjectStore } from '@/lib/state/projectStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { isAbort } from '@/lib/state/progressStore';
import { useUiStore } from '@/lib/state/uiStore';
import { addImportedAssetLayer, importSvgFile } from '@/editor/commands/projectCommands';
import { addChartFromFile, isTableFile } from '@/editor/commands/chartCommands';
import { openNativeProjectPath } from '@/editor/export/calqoFile';
import { isDesignFile } from '@/editor/interchange/accept';
import { artboardPointAt } from '@/editor/canvas/stagePoint';
import { saveImageBlobAsset } from '@/lib/utils/imageAsset';

function mimeFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return 'image/png';
}

function nameFromPath(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function blobPart(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function addImage(
  path: string,
  point: { x: number; y: number },
): Promise<void> {
  const projectId = useWorkspaceStore.getState().activeProjectId;
  const project = projectId ? useProjectStore.getState().projects[projectId] : null;
  if (!project || !files.readBinaryFileFromDisk) return;
  const artboardId = useSelectionStore.getState().activeArtboardId;
  const artboard =
    project.artboards.find((candidate) => candidate.id === artboardId) ??
    project.artboards[0];
  if (!artboard) return;
  const mimeType = mimeFromPath(path);
  const bytes = await files.readBinaryFileFromDisk(path);
  if (mimeType === 'image/svg+xml') {
    try {
      const file = new File([blobPart(bytes)], nameFromPath(path), { type: mimeType });
      await importSvgFile(project.id, artboard.id, file, { point });
    } catch {
      useUiStore.getState().setToast(i18n.t('editor:svgLibrary.importFailed'));
    }
    return;
  }
  const blob = new Blob([blobPart(bytes)], { type: mimeType });
  const asset = await saveImageBlobAsset(project.id, blob, {
    name: nameFromPath(path),
    mimeType,
  });
  addImportedAssetLayer(project.id, asset, point.x, point.y);
}

function showOpenError(error: unknown) {
  if (!isAbort(error))
    useUiStore.getState().setToast(i18n.t('editor:export.importFailed'));
}

export function installFinderOpens(): () => void {
  if (!files.onOpenFiles || !files.takeOpenFiles) return () => {};
  const take = files.takeOpenFiles;
  let disposed = false;
  let stop: (() => void) | undefined;
  let pending = Promise.resolve();
  function drain() {
    pending = pending
      .then(async () => {
        if (disposed) return;
        const paths = await take();
        for (const path of paths)
          await openNativeProjectPath(path).catch(showOpenError);
      })
      .catch(showOpenError);
  }
  // Subscribe before draining so a request arriving during startup cannot be missed.
  void files
    .onOpenFiles(drain)
    .then((unlisten) => {
      if (disposed) return unlisten();
      stop = unlisten;
      drain();
    })
    .catch(showOpenError);
  return () => {
    disposed = true;
    stop?.();
  };
}

const activeProjectOpen = () => !!useWorkspaceStore.getState().activeProjectId;

async function handlePath(
  path: string,
  point: { x: number; y: number } | null,
): Promise<void> {
  const lower = path.toLowerCase();
  if (lower.endsWith('.calqo') || lower.endsWith('.json')) {
    await openNativeProjectPath(path).catch(showOpenError);
    return;
  }
  if (isDesignFile(path) || (lower.endsWith('.svg') && !activeProjectOpen())) {
    if (!files.readBinaryFileFromDisk) return;
    const bytes = await files.readBinaryFileFromDisk(path);
    const file = new File([blobPart(bytes)], nameFromPath(path));
    useUiStore.getState().setToolDialog({ kind: point ? 'place' : 'open', file });
    return;
  }
  const projectId = useWorkspaceStore.getState().activeProjectId;
  if (point && projectId && isTableFile(path) && files.readBinaryFileFromDisk) {
    const bytes = await files.readBinaryFileFromDisk(path);
    addChartFromFile(projectId, bytes, point);
    return;
  }
  if (point && /\.(png|jpe?g|webp|svg)$/.test(lower))
    await addImage(path, point);
}

export function installNativeFileDrops(): () => void {
  if (!platformRuntime.capabilities.fileDrops) return () => {};
  let cleanup: (() => void) | null = null;
  void import('@tauri-apps/api/webview').then(({ getCurrentWebview }) =>
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== 'drop') return;
        const { paths, position } = event.payload;
        // Tauri reports device pixels.
        const at = artboardPointAt(
          position.x / window.devicePixelRatio,
          position.y / window.devicePixelRatio,
        );
        void (async () => {
          for (const [i, path] of paths.entries())
            // Later files step down and right, so none hides another.
            await handlePath(path, at && { x: at.x + i * 24, y: at.y + i * 24 });
        })().catch((error) => {
          if (isAbort(error)) return;
          console.error('[Calqo] native file drop failed', error);
        });
      })
      .then((unlisten) => {
        cleanup = unlisten;
      }),
  );
  return () => cleanup?.();
}
