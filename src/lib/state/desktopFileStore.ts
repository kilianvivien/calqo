import { create } from 'zustand';

export type DiskSaveState =
  'unlinked' | 'saved' | 'unsaved' | 'saving' | 'error';

export interface DesktopFileMeta {
  path: string | null;
  diskState: DiskSaveState;
  lastSavedAt: string | null;
}

export function hasDiskChanges(meta?: DesktopFileMeta): boolean {
  return !!meta && meta.diskState !== 'saved' && meta.diskState !== 'unlinked';
}

function promote(paths: string[], path: string) {
  return [path, ...paths.filter((other) => other !== path)].slice(0, 10);
}

interface DesktopFileState {
  recent: string[];
  promote: (path: string) => void;
  clearRecent: () => void;
  files: Record<string, DesktopFileMeta>;
  linkFile: (projectId: string, path: string, state?: DiskSaveState) => void;
  setDiskState: (projectId: string, state: DiskSaveState) => void;
  markUnsaved: (projectId: string) => void;
  clearFile: (projectId: string) => void;
}

export const useDesktopFileStore = create<DesktopFileState>((set) => ({
  files: {},
  recent: [],
  promote: (path) => set((s) => ({ recent: promote(s.recent, path) })),
  clearRecent: () => set({ recent: [] }),

  linkFile: (projectId, path, diskState = 'saved') =>
    set((state) => ({
      recent: promote(state.recent, path),
      files: {
        ...state.files,
        [projectId]: {
          path,
          diskState,
          lastSavedAt: diskState === 'saved' ? new Date().toISOString() : null,
        },
      },
    })),

  setDiskState: (projectId, diskState) =>
    set((state) => {
      const current = state.files[projectId] ?? {
        path: null,
        diskState: 'unlinked' as DiskSaveState,
        lastSavedAt: null,
      };
      return {
        files: {
          ...state.files,
          [projectId]: {
            ...current,
            diskState,
            lastSavedAt:
              diskState === 'saved'
                ? new Date().toISOString()
                : current.lastSavedAt,
          },
        },
      };
    }),

  markUnsaved: (projectId) =>
    set((state) => {
      const current = state.files[projectId];
      if (
        !current ||
        current.diskState === 'unsaved' ||
        current.diskState === 'unlinked'
      )
        return state;
      return {
        files: {
          ...state.files,
          [projectId]: { ...current, diskState: 'unsaved' },
        },
      };
    }),

  clearFile: (projectId) =>
    set((state) => {
      const files = { ...state.files };
      delete files[projectId];
      return { files };
    }),
}));

export const desktopFileStore = useDesktopFileStore;
