import { windowLink } from '@/lib/adapters/window/windowLink';
import { desktopFileStore } from './desktopFileStore';
import { workspaceStore } from './workspaceStore';

/**
 * Each open project belongs to one window (1.4), so two windows never save
 * over each other. The window holds a lock while the project is one of its
 * tabs.
 */

const claims = new Map<string, () => void>();
const asking = new Map<string, Promise<boolean>>();

const lockName = (id: string) => `calqo-project-${id}`;

/** Take a project for this window. False when another window has it, after
 * waiting `waitMs` for that window to let go. */
export function claimProject(id: string, waitMs = 0): Promise<boolean> {
  if (claims.has(id)) return Promise.resolve(true);
  const pending = asking.get(id);
  if (pending) return pending;
  const claim = windowLink
    .hold(lockName(id), waitMs)
    .then((release) => {
      if (release) claims.set(id, release);
      return release !== null;
    })
    .finally(() => asking.delete(id));
  asking.set(id, claim);
  return claim;
}

export function releaseProject(id: string): void {
  claims.get(id)?.();
  claims.delete(id);
}

// Every way to close a tab ends here.
workspaceStore.subscribe(({ openTabIds }, previous) => {
  if (openTabIds === previous.openTabIds) return;
  for (const id of previous.openTabIds)
    if (!openTabIds.includes(id)) releaseProject(id);
  // Normally held already, before the project was read.
  for (const id of openTabIds)
    if (!previous.openTabIds.includes(id)) void claimProject(id);
});

/** Files on disk have one owner too: the window with the linked project. */
const paths = new Map<string, () => void>();
const pathLock = (path: string) => `calqo-file-${path}`;

export async function fileIsElsewhere(path: string): Promise<boolean> {
  return !paths.has(path) && (await windowLink.held()).has(pathLock(path));
}

desktopFileStore.subscribe(({ files }, previous) => {
  if (files === previous.files) return;
  const linked = new Set(
    Object.values(files).flatMap(({ path }) => path ?? []),
  );
  for (const [path, release] of paths)
    if (!linked.has(path)) {
      paths.delete(path);
      release();
    }
  for (const path of linked) {
    if (paths.has(path)) continue;
    let wanted = true;
    let release: (() => void) | null = null;
    paths.set(path, () => {
      wanted = false;
      release?.();
    });
    // A window that hands the file over lets go a moment later.
    void windowLink.hold(pathLock(path), 5_000).then((held) => {
      release = held;
      if (!wanted) held?.();
    });
  }
});
