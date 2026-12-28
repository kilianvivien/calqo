import { createId } from '@/lib/utils/ids';

/**
 * Which Calqo window this is (1.4). The main window keeps its tabs in
 * localStorage, under the keys used since 1.0. Every other window has its own
 * place, so two windows never write over each other's list of open projects.
 */

const LIST = 'calqo-windows';
const ID = 'calqo-window-id';
const MAIN = 'main';
/** Saved per window: the open tabs, and `workspaceSession` keys. */
const KEYS = [
  'calqo-workspace',
  'calqo-session-views',
  'calqo-session-documents',
];

interface Session {
  id: string;
  /** Null when storage is blocked. */
  area: Storage | null;
  suffix: string;
}

function area(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

/** The Mac app names its windows. */
function tauriLabel(): string | null {
  const internals = (
    globalThis as {
      __TAURI_INTERNALS__?: {
        metadata?: { currentWindow?: { label?: string } };
      };
    }
  ).__TAURI_INTERNALS__;
  return internals ? (internals.metadata?.currentWindow?.label ?? MAIN) : null;
}

const mainSession = (): Session => ({
  id: MAIN,
  area: area('localStorage'),
  suffix: '',
});

let session = mainSession();

export const windowId = () => session.id;

function read(store: Storage | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(store: Storage | null, key: string, value: string | null) {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, value);
  } catch {
    // Private browsing or a full store must not prevent editing.
  }
}

/** Storage for what belongs to this window alone. */
export const windowStorage = {
  get: (key: string) => read(session.area, key + session.suffix),
  set: (key: string, value: string) =>
    write(session.area, key + session.suffix, value),
};

/** The other windows of the Mac app that open again after a restart. */
export function savedWindows(): string[] {
  try {
    const list: unknown = JSON.parse(read(area('localStorage'), LIST) ?? '[]');
    return Array.isArray(list)
      ? list.filter((id) => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}
const saveWindows = (ids: string[]) =>
  write(area('localStorage'), LIST, JSON.stringify(ids));

export function rememberWindow(id: string): void {
  if (!savedWindows().includes(id)) saveWindows([...savedWindows(), id]);
}

/** Every saved value of one key, for all windows. */
export function savedForAllWindows(key: string): string[] {
  return ['', ...savedWindows().map((id) => `:${id}`)].flatMap(
    (suffix) => read(area('localStorage'), key + suffix) ?? [],
  );
}

/** A closed window does not come back. */
export function forgetWindow(id: string = session.id): void {
  if (id === MAIN) return;
  saveWindows(savedWindows().filter((other) => other !== id));
  for (const key of KEYS) write(area('localStorage'), `${key}:${id}`, null);
}

/** The main window was closed before the others. Take over one of theirs, so
 * that the app never starts with an empty window in front. */
function adoptWindow(): void {
  const store = area('localStorage');
  const [next] = savedWindows();
  if (!next) return;
  try {
    const { openTabIds } = JSON.parse(read(store, KEYS[0]) ?? '{}') as {
      openTabIds?: string[];
    };
    if (openTabIds?.length) return;
  } catch {
    // Damaged: replace it.
  }
  for (const key of KEYS) write(store, key, read(store, `${key}:${next}`));
  forgetWindow(next);
}

/** Hold the place of the main window for as long as this page lives. */
function claimMain(waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request(
        'calqo-window-main',
        { signal: AbortSignal.timeout(waitMs) },
        () => {
          resolve(true);
          return new Promise(() => {});
        },
      )
      .catch(() => resolve(false));
  });
}

/** Find out which window this is, before anything reads its storage. */
export async function openWindowSession(): Promise<void> {
  const local = area('localStorage');
  const tab = area('sessionStorage');
  const label = tauriLabel();
  if (label !== null) {
    if (label !== MAIN)
      session = { id: label, area: local, suffix: `:${label}` };
    // A reload keeps the other windows open, so there is nothing to adopt.
    else if (!read(tab, ID)) adoptWindow();
    write(tab, ID, label);
    return;
  }
  if (!navigator.locks || typeof AbortSignal.timeout !== 'function') return;
  const known = read(tab, ID);
  const url = new URL(location.href);
  const asked = url.searchParams.get('window') === 'new';
  if (asked) {
    // Only once: a reload keeps this window's tabs.
    url.searchParams.delete('window');
    history.replaceState(null, '', url);
  }
  // Reloading the main window can start before the old page let go. Otherwise a
  // window that holds the place is really open.
  if (
    !asked &&
    (known === null || known === MAIN) &&
    (await claimMain(known === MAIN ? 1_500 : 150))
  ) {
    write(tab, ID, MAIN);
    return;
  }
  // A duplicated browser tab starts with a copy of the other one's session.
  const id =
    known && known !== MAIN && !asked ? known : createId('window');
  if (id !== known) for (const key of KEYS) write(tab, key, null);
  write(tab, ID, id);
  session = { id, area: tab, suffix: '' };
}
