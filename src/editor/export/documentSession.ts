import { files, workspaceSession } from '@/lib/adapters';
import {
  desktopFileStore as disk,
  type DesktopFileMeta,
} from '@/lib/state/desktopFileStore';
import { savedForAllWindows } from '@/lib/platform/windowSession';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { useUiStore } from '@/lib/state/uiStore';
import i18n from '@/lib/i18n';

type Session = { recent?: string[]; files: Record<string, DesktopFileMeta> };
/** The recent files belong to the app, and the linked files to a window. */
const RECENT = 'calqo-recent-files';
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

function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
}
const pathList = (value: unknown): string[] | null =>
  Array.isArray(value)
    ? value.filter((p) => typeof p === 'string').slice(0, 10)
    : null;

function readRecent() {
  try {
    return pathList(parse(localStorage.getItem(RECENT)));
  } catch {
    return null;
  }
}

/** Files linked in the other windows, whose access must be kept too. */
function linkedElsewhere(): string[] {
  return savedForAllWindows('calqo-session-documents').flatMap((text) =>
    Object.values((parse(text) as Session | null)?.files ?? {}).flatMap(
      ({ path }) => path ?? [],
    ),
  );
}

export function installDocumentSession() {
  if (!files.rememberDocuments) return () => {};
  const saved = workspaceSession.read<Session>('documents');
  // Before 1.4 the list was kept with the linked files.
  const recent = readRecent() ?? pathList(saved?.recent) ?? [];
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
    workspaceSession.write('documents', { files: links });
    if (recent !== previous.recent)
      try {
        localStorage.setItem(RECENT, JSON.stringify(recent));
      } catch {
        // The menu still works until the app closes.
      }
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
        ...linkedElsewhere(),
      ]),
    ];
    pending = pending
      .then(() => files.rememberDocuments!(paths, updated ?? null))
      .catch(unavailableDocument);
  });
  const onStorage = ({ key, newValue }: StorageEvent) => {
    const next = key === RECENT && pathList(parse(newValue));
    if (next) disk.setState({ recent: next });
  };
  window.addEventListener('storage', onStorage);
  return () => {
    disposed = true;
    window.removeEventListener('storage', onStorage);
    stop();
  };
}
