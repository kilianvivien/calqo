import { files, workspaceSession } from '@/lib/adapters';
import {
  desktopFileStore as disk,
  type DesktopFileMeta,
} from '@/lib/state/desktopFileStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { useUiStore } from '@/lib/state/uiStore';
import i18n from '@/lib/i18n';

type Session = { recent: string[]; files: Record<string, DesktopFileMeta> };
let pending = Promise.resolve();

export function flushDocumentSession() {
  return pending;
}

export async function restoreAccess(path: string) {
  await pending;
  if (!files.restoreDocument) return true;
  return files.restoreDocument(path).catch(() => false);
}

export function unavailableDocument() {
  useUiStore.getState().setToast(i18n.t('editor:recentFiles.unavailable'));
}

export function installDocumentSession() {
  if (!files.rememberDocuments) return () => {};
  const saved = workspaceSession.read<Session>('documents');
  const recent = Array.isArray(saved?.recent)
    ? saved.recent.filter((p) => typeof p === 'string').slice(0, 10)
    : [];
  const links: Session['files'] = {};
  for (const id of workspaceStore.getState().openTabIds) {
    const meta = saved?.files?.[id];
    if (typeof meta?.path === 'string') {
      links[id] = {
        ...meta,
        diskState: meta.diskState === 'saved' ? 'saved' : 'unsaved',
      };
    }
  }
  disk.setState({ recent, files: links });
  let disposed = false;
  for (const [id, meta] of Object.entries(links)) {
    const path = meta.path!;
    void restoreAccess(path).then((ok) => {
      if (!disposed && !ok && disk.getState().files[id]?.path === path) {
        disk.getState().clearFile(id);
        unavailableDocument();
      }
    });
  }
  const stop = disk.subscribe(({ files: links, recent }, previous) => {
    workspaceSession.write('documents', { files: links, recent });
    // Only linkFile changes both maps. Focusing an existing tab must
    // never accept an external revision as the one we last wrote.
    const updated =
      recent !== previous.recent && links !== previous.files ? recent[0] : null;
    if (
      recent === previous.recent &&
      Object.keys(links).length === Object.keys(previous.files).length
    )
      return;
    const paths = [
      ...new Set([
        ...recent,
        ...Object.values(links).flatMap((m) => (m.path ? [m.path] : [])),
      ]),
    ];
    pending = pending
      .then(() => files.rememberDocuments!(paths, updated ?? null))
      .catch(unavailableDocument);
  });
  return () => {
    disposed = true;
    stop();
  };
}
